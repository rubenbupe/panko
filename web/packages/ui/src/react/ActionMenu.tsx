import * as React from "react";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuRadioGroup,
	ContextMenuRadioItem,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
	ContextMenuTrigger,
} from "./ui/context-menu";
import {
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
} from "./ui/dropdown-menu";

/**
 * One entry of a menu, as data, so the same actions can fill a «⋯»
 * DropdownMenu and the ContextMenu (right click / long press) of the thing they
 * act on without being written twice.
 *
 * - an action (the default `type`): `label`, `icon`, `onSelect` and/or `href`
 *   (a link: `newTab` opens it in a new tab; `onSelect` also runs when it is
 *   followed), `variant="destructive"`, `disabled`;
 * - `separator`; `label` (a heading in the menu);
 * - `sub`: a submenu of more entries;
 * - `radio`: pick one of `options` (`value`, `label`, an optional muted `hint`).
 *
 * `false`, `null` and `undefined` are skipped (handy for conditional entries),
 * and so are separators at either end or next to another one.
 */
export type MenuAction =
	| {
			type?: "item";
			label: React.ReactNode;
			icon?: React.ReactNode;
			onSelect?: () => void;
			href?: string;
			newTab?: boolean;
			variant?: "default" | "destructive";
			disabled?: boolean;
	  }
	| { type: "separator" }
	| { type: "label"; label: React.ReactNode }
	| { type: "sub"; label: React.ReactNode; icon?: React.ReactNode; actions: MenuActionList }
	| {
			type: "radio";
			value: string;
			onValueChange: (value: string) => void;
			options: { value: string; label: React.ReactNode; hint?: React.ReactNode }[];
	  };

export type MenuActionList = (MenuAction | false | null | undefined)[];

/** the entries that show: no gaps, no separator at either end or twice in a row */
function tidy(list: MenuActionList): MenuAction[] {
	const out: MenuAction[] = [];
	for (const a of list) {
		if (!a) continue;
		if (a.type === "separator" && (out.length === 0 || out[out.length - 1]!.type === "separator")) continue;
		out.push(a);
	}
	while (out.length && out[out.length - 1]!.type === "separator") out.pop();
	return out;
}

const KITS = {
	dropdown: {
		Item: DropdownMenuItem,
		Label: DropdownMenuLabel,
		Separator: DropdownMenuSeparator,
		Sub: DropdownMenuSub,
		SubTrigger: DropdownMenuSubTrigger,
		SubContent: DropdownMenuSubContent,
		RadioGroup: DropdownMenuRadioGroup,
		RadioItem: DropdownMenuRadioItem,
	},
	context: {
		Item: ContextMenuItem,
		Label: ContextMenuLabel,
		Separator: ContextMenuSeparator,
		Sub: ContextMenuSub,
		SubTrigger: ContextMenuSubTrigger,
		SubContent: ContextMenuSubContent,
		RadioGroup: ContextMenuRadioGroup,
		RadioItem: ContextMenuRadioItem,
	},
} as const;

function MenuActions({ actions, kit }: { actions: MenuActionList; kit: keyof typeof KITS }) {
	const K = KITS[kit];
	return (
		<>
			{tidy(actions).map((a, i) => {
				switch (a.type) {
					case "separator":
						return <K.Separator key={i} />;
					case "label":
						return (
							<K.Label key={i}>
								<span className="block truncate">{a.label}</span>
							</K.Label>
						);
					case "sub":
						return (
							<K.Sub key={i}>
								<K.SubTrigger>
									{a.icon}
									{a.label}
								</K.SubTrigger>
								<K.SubContent>
									<MenuActions actions={a.actions} kit={kit} />
								</K.SubContent>
							</K.Sub>
						);
					case "radio":
						return (
							<K.RadioGroup key={i} value={a.value} onValueChange={a.onValueChange}>
								{a.options.map((o) => (
									<K.RadioItem key={o.value} value={o.value}>
										{o.label}
										{o.hint && <span className="ml-auto text-xs text-muted">{o.hint}</span>}
									</K.RadioItem>
								))}
							</K.RadioGroup>
						);
					default:
						return a.href ? (
							<K.Item key={i} asChild variant={a.variant} disabled={a.disabled} onSelect={a.onSelect}>
								<a href={a.href} {...(a.newTab ? { target: "_blank", rel: "noopener" } : {})}>
									{a.icon}
									{a.label}
								</a>
							</K.Item>
						) : (
							<K.Item key={i} variant={a.variant} disabled={a.disabled} onSelect={a.onSelect}>
								{a.icon}
								{a.label}
							</K.Item>
						);
				}
			})}
		</>
	);
}

/** the entries of a `DropdownMenuContent`, from a `MenuAction` list */
export function DropdownMenuActions({ actions }: { actions: MenuActionList }) {
	return <MenuActions actions={actions} kit="dropdown" />;
}

/** the entries of a `ContextMenuContent`, from a `MenuAction` list */
export function ContextMenuActions({ actions }: { actions: MenuActionList }) {
	return <MenuActions actions={actions} kit="context" />;
}

/** the list is built only when the menu opens (a long list of cards each with a menu stays cheap) */
function LazyActions({ actions }: { actions: () => MenuActionList }) {
	return <ContextMenuActions actions={actions()} />;
}

/**
 * A right-click menu (a long press on touch; Shift+F10 or the menu key from
 * the keyboard) on one thing: a card, a row, a sidebar link. `children` is that
 * thing, a single element that takes a ref (it becomes the trigger, `asChild`);
 * make it focusable if nothing in it is, so the keyboard can open the menu too.
 * `actions` are the same `MenuAction`s as its «⋯» menu, or a function that
 * builds them when the menu opens. `disabled` lets the browser's own menu
 * through (e.g. while a list is in selection mode). Other props go to the
 * trigger, so it can itself sit inside an `asChild` parent
 * (`<SidebarMenuButton asChild><ActionContextMenu …><a …/></ActionContextMenu></SidebarMenuButton>`).
 */
export function ActionContextMenu({
	actions,
	onOpenChange,
	children,
	...trigger
}: Omit<React.ComponentProps<typeof ContextMenuTrigger>, "asChild" | "children"> & {
	actions: MenuActionList | (() => MenuActionList);
	onOpenChange?: (open: boolean) => void;
	children: React.ReactElement;
}) {
	return (
		<ContextMenu onOpenChange={onOpenChange}>
			<ContextMenuTrigger asChild {...trigger}>
				{children}
			</ContextMenuTrigger>
			<ContextMenuContent>{typeof actions === "function" ? <LazyActions actions={actions} /> : <ContextMenuActions actions={actions} />}</ContextMenuContent>
		</ContextMenu>
	);
}

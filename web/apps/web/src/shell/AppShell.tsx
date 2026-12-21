import * as React from "react";
import {
	IconBook2,
	IconCalendarWeek,
	IconCompass,
	IconDots,
	IconExternalLink,
	IconFolder,
	IconFolderQuestion,
	IconTag,
	IconPencil,
	IconPlus,
	IconSettings,
	IconShoppingCart,
	IconTrash,
} from "@tabler/icons-react";
import {
	ActionContextMenu,
	DropdownMenu,
	DropdownMenuActions,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupAction,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarInset,
	SidebarMenu,
	SidebarMenuAction,
	SidebarMenuBadge,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarProvider,
	SidebarRail,
	type MenuActionList,
	cn,
	useIsMobile,
} from "@panko/ui/react";
import { useSettings, type TabId } from "../state/settings";
import { go, href, importHandoff, type Route } from "../router";
import { scopeOfRoute, searchPath } from "../data/search";
import { SearchDialog } from "./SearchDialog";
import { ImportDialog, type ImportKind } from "./ImportDialog";
import { sharedImportKind, takeSharedFiles } from "../data/sharedFiles";
import { NameDialog, TagDialog } from "./LibraryDialogs";
import { createCollection, deleteCollection, deleteTag, renameCollection, useCollections, useLibraryCounts, useTags, type Collection, type Tag } from "../data/library";
import { useRecords } from "../data/store";
import { TagIcon } from "../parts/tags";
import { AccountMenu, AdoptionDialog, RevokedBanner } from "./AccountWidgets";
import { PankoLogo } from "../parts/PankoLogo";
import { TimerDock } from "./TimerDock";
import { CookMode } from "../screens/CookMode";
import { useCook } from "../state/cook";
import { t } from "../i18n";

type AppState = {
	openSearch: () => void;
	/** `initial`: a link or text to start from (a share, an `#/import` link) */
	openImport: (kind?: ImportKind, initial?: string, files?: File[]) => void;
	newFolder: (then?: (id: string) => void) => void;
	editFolder: (folder: Collection) => void;
	editTag: (tag: Tag) => void;
	newTag: () => void;
};
const AppContext = React.createContext<AppState | null>(null);
export const useApp = () => React.useContext(AppContext)!;

export function AppShell({ route, children }: { route: Route; children: React.ReactNode }) {
	const [searchOpen, setSearchOpen] = React.useState(false);
	const [importKind, setImportKind] = React.useState<ImportKind | null>(null);
	const [importInitial, setImportInitial] = React.useState<string | undefined>(undefined);
	const [importFiles, setImportFiles] = React.useState<File[] | undefined>(undefined);
	const [folderDialog, setFolderDialog] = React.useState<{ folder?: Collection; then?: (id: string) => void } | null>(null);
	const [tagDialog, setTagDialog] = React.useState<Tag | "new" | null>(null);
	const [settings] = useSettings();
	const cook = useCook();
	const counts = useLibraryCounts();
	const collections = useCollections();
	const tags = useTags();
	const shopping = useRecords("shoppingItem");
	const toBuy = shopping.filter((i) => !i.isChecked).length;

	const NAV = [
		{ id: "recipes", label: t("common.recipes"), icon: IconBook2, badge: counts.all ? String(counts.all) : undefined, match: ["recipes", "recipe", "edit", "new"] },
		{ id: "plan", label: t("common.plan"), icon: IconCalendarWeek, match: ["plan"] },
		{ id: "shopping", label: t("common.shopping"), icon: IconShoppingCart, badge: toBuy ? String(toBuy) : undefined, match: ["shopping"] },
		{ id: "discover", label: t("common.discover"), icon: IconCompass, match: ["discover"] },
	];
	// Settings › Tabs: their order and which ones show (Recipes always does)
	const nav = settings.tabOrder
		.map((id) => NAV.find((item) => item.id === id)!)
		.filter((item) => item && (item.id === "recipes" || !settings.hiddenTabs.includes(item.id as TabId)));
	const inRecipes = route.name === "recipes";

	// the search: on a phone its page (like the apps' Search tab), limited to the folder or tag on screen; on a
	// larger screen the ⌘K palette (⌘K is listened for by the PageBarSearch in every screen's bar)
	const mobile = useIsMobile();
	const searchFrom = React.useRef({ mobile, route });
	searchFrom.current = { mobile, route };
	const state = React.useMemo<AppState>(
		() => ({
			openSearch: () => {
				const { mobile, route } = searchFrom.current;
				if (mobile) go(searchPath("", scopeOfRoute(route)));
				else setSearchOpen(true);
			},
			openImport: (kind = "menu", initial, files) => {
				setImportInitial(initial);
				setImportFiles(files);
				setImportKind(kind);
			},
			newFolder: (then) => setFolderDialog({ then }),
			editFolder: (folder) => setFolderDialog({ folder }),
			editTag: (tag) => setTagDialog(tag),
			newTag: () => setTagDialog("new"),
		}),
		[],
	);

	// #/import?url=…|text=… (the PWA share target, an import link): the import dialog, in place of the address (no
	// history entry for it). #/search (the app's shortcut) is the search page (screens/Search.tsx)
	React.useEffect(() => {
		if (route.name !== "import") return;
		const handoff = importHandoff(route.query);
		window.location.replace("#/recipes");
		if (handoff?.kind === "files") void openShared();
		else state.openImport(handoff?.kind ?? "menu", handoff?.value);
		// files shared to the app: photos or a PDF to read with AI, a .panko file, another app's export
		async function openShared() {
			const files = await takeSharedFiles();
			if (!files.length) return state.openImport("menu");
			// (photos and PDFs need AI import: without it, the server's answer says so in the dialog)
			const kind = sharedImportKind(files);
			state.openImport(kind, undefined, kind === "photo" ? files.slice(0, 6) : files.slice(0, 1));
		}
	}, [route, state]);

	return (
		<AppContext.Provider value={state}>
			<SidebarProvider>
				<Sidebar variant="inset" collapsible="icon">
					<SidebarHeader>
						<PankoLogo size="sm" />
					</SidebarHeader>
					<SidebarContent>
						<SidebarGroup>
							<SidebarGroupLabel>{t("library.nav.library")}</SidebarGroupLabel>
							<SidebarGroupContent>
								<SidebarMenu>
									{nav.map((item) => (
										<SidebarMenuItem key={item.id}>
											<SidebarMenuButton
												asChild
												isActive={item.id === "recipes" ? ["recipe", "edit", "new"].includes(route.name) || (inRecipes && !route.param) : item.match.includes(route.name)}
												tooltip={item.label}
											>
												<a href={href(item.id)}>
													<item.icon />
													<span>{item.label}</span>
												</a>
											</SidebarMenuButton>
											{item.badge && <SidebarMenuBadge variant="secondary">{item.badge}</SidebarMenuBadge>}
										</SidebarMenuItem>
									))}
								</SidebarMenu>
							</SidebarGroupContent>
						</SidebarGroup>
						{/* Collapsed: folders and tags are one icon each that opens its list alongside */}
						<SidebarGroup className="hidden group-data-[collapsible=icon]:flex">
							<SidebarGroupContent>
								<SidebarMenu>
									<SidebarMenuItem>
										<DropdownMenu>
											<DropdownMenuTrigger asChild>
												<SidebarMenuButton tooltip={t("library.nav.folders")} isActive={inRecipes && !!route.param}>
													<IconFolder />
													<span>{t("library.nav.folders")}</span>
												</SidebarMenuButton>
											</DropdownMenuTrigger>
											<DropdownMenuContent side="right" align="start" className="max-h-96 min-w-56 overflow-y-auto">
												<DropdownMenuLabel>{t("library.nav.folders")}</DropdownMenuLabel>
												{collections.map((folder) => (
													<CollapsedLink key={folder.id} to={`recipes/${folder.id}`} icon={IconFolder} name={folder.name} count={counts.byCollection.get(folder.id) ?? 0} />
												))}
												{settings.showUnsorted && <CollapsedLink to="recipes/unsorted" icon={IconFolderQuestion} name={t("library.nav.unsorted")} count={counts.unsorted} />}
												<DropdownMenuSeparator />
												<DropdownMenuItem onSelect={() => setFolderDialog({})}>
													<IconPlus />
													{t("library.folder.new")}
												</DropdownMenuItem>
											</DropdownMenuContent>
										</DropdownMenu>
									</SidebarMenuItem>
									<SidebarMenuItem>
										<DropdownMenu>
											<DropdownMenuTrigger asChild>
												<SidebarMenuButton tooltip={t("library.nav.tags")} isActive={route.name === "tag"}>
													<IconTag />
													<span>{t("library.nav.tags")}</span>
												</SidebarMenuButton>
											</DropdownMenuTrigger>
											<DropdownMenuContent side="right" align="start" className="max-h-96 min-w-56 overflow-y-auto">
												<DropdownMenuLabel>{t("library.nav.tags")}</DropdownMenuLabel>
												{tags.map((tag) => (
													<DropdownMenuItem key={tag.id} asChild>
														<a href={href(`tag/${tag.id}`)}>
															<TagIcon color={tag.color} />
															<span className="flex-1 truncate">{tag.name}</span>
														</a>
													</DropdownMenuItem>
												))}
												{tags.length > 0 && <DropdownMenuSeparator />}
												<DropdownMenuItem onSelect={() => setTagDialog("new")}>
													<IconPlus />
													{t("library.tag.new")}
												</DropdownMenuItem>
											</DropdownMenuContent>
										</DropdownMenu>
									</SidebarMenuItem>
								</SidebarMenu>
							</SidebarGroupContent>
						</SidebarGroup>
						<SidebarGroup className="group-data-[collapsible=icon]:hidden">
							<SidebarGroupLabel>{t("library.nav.folders")}</SidebarGroupLabel>
							<SidebarGroupAction title={t("library.folder.new")} onClick={() => setFolderDialog({})}>
								<IconPlus />
								<span className="sr-only">{t("library.folder.new")}</span>
							</SidebarGroupAction>
							<SidebarGroupContent>
								<SidebarMenu>
									{collections.map((folder) => (
										<FolderLink
											key={folder.id}
											id={folder.id}
											name={folder.name}
											count={counts.byCollection.get(folder.id) ?? 0}
											icon={IconFolder}
											route={route}
											actions={itemActions(() => setFolderDialog({ folder }), () => void deleteCollection(folder), t("library.folder.renameTitle"), t("library.folder.delete"))}
										>
											<ItemMenu label={folder.name} actions={itemActions(() => setFolderDialog({ folder }), () => void deleteCollection(folder), t("library.folder.renameTitle"), t("library.folder.delete"))} />
										</FolderLink>
									))}
									{settings.showUnsorted && <FolderLink id="unsorted" name={t("library.nav.unsorted")} count={counts.unsorted} icon={IconFolderQuestion} route={route} />}
								</SidebarMenu>
							</SidebarGroupContent>
						</SidebarGroup>
						<SidebarGroup className="group-data-[collapsible=icon]:hidden">
							<SidebarGroupLabel>{t("library.nav.tags")}</SidebarGroupLabel>
							<SidebarGroupAction title={t("library.tag.new")} onClick={() => setTagDialog("new")}>
								<IconPlus />
								<span className="sr-only">{t("library.tag.new")}</span>
							</SidebarGroupAction>
							<SidebarGroupContent>
								<SidebarMenu>
									{tags.map((tag) => (
										<SidebarMenuItem key={tag.id}>
											<SidebarMenuButton asChild size="sm" isActive={route.name === "tag" && route.param === tag.id}>
												<ActionContextMenu actions={withOpenInNewTab(`tag/${tag.id}`, itemActions(() => setTagDialog(tag), () => void deleteTag(tag), t("library.tag.edit"), t("library.tag.delete")))}>
													<a href={href(`tag/${tag.id}`)}>
														<TagIcon color={tag.color} />
														<span>{tag.name}</span>
													</a>
												</ActionContextMenu>
											</SidebarMenuButton>
											<ItemMenu label={tag.name} actions={itemActions(() => setTagDialog(tag), () => void deleteTag(tag), t("library.tag.edit"), t("library.tag.delete"))} />
										</SidebarMenuItem>
									))}
								</SidebarMenu>
							</SidebarGroupContent>
						</SidebarGroup>
					</SidebarContent>
					<SidebarFooter>
						<SidebarMenu>
							<SidebarMenuItem>
								<SidebarMenuButton asChild isActive={route.name === "settings"} tooltip={t("common.settings")}>
									<a href={href("settings")}>
										<IconSettings />
										<span>{t("common.settings")}</span>
									</a>
								</SidebarMenuButton>
							</SidebarMenuItem>
						</SidebarMenu>
						<AccountMenu />
					</SidebarFooter>
					<SidebarRail aria-label={t("common.ds.toggleSidebar")} title={t("common.ds.toggleSidebar")} />
				</Sidebar>
				<SidebarInset>
					<RevokedBanner />
					{children}
					{/* spacer so the bottom tabs don't cover the end of the page */}
					<div
						aria-hidden
						// ds-check-ignore: the iPhone safe area (home indicator) can only be read with env()
						className="h-[calc(4rem+env(safe-area-inset-bottom))] shrink-0 md:hidden"
					/>
				</SidebarInset>
				<BottomTabs
					items={[...nav, { id: "settings", label: t("common.settings"), icon: IconSettings, badge: undefined, match: ["settings"] }]}
					active={(id) => (id === "recipes" ? ["recipes", "recipe", "edit", "new", "tag"].includes(route.name) : (NAV.find((n) => n.id === id)?.match ?? [id]).includes(route.name))}
				/>
			</SidebarProvider>
			<SearchDialog open={searchOpen} onOpenChange={setSearchOpen} route={route} />
			<ImportDialog kind={importKind} initial={importInitial} files={importFiles} onClose={() => setImportKind(null)} />
			<NameDialog
				open={!!folderDialog}
				title={folderDialog?.folder ? t("library.folder.renameTitle") : t("library.folder.new")}
				label={t("library.folder.nameLabel")}
				initial={folderDialog?.folder?.name ?? ""}
				submitLabel={folderDialog?.folder ? t("common.save") : t("library.folder.create")}
				onClose={() => setFolderDialog(null)}
				onSubmit={async (name) => {
					if (folderDialog?.folder) await renameCollection(folderDialog.folder.id, name);
					else {
						const id = await createCollection(name);
						if (folderDialog?.then) folderDialog.then(id);
						else go(`recipes/${id}`);
					}
				}}
			/>
			<TagDialog tag={tagDialog} onClose={() => setTagDialog(null)} />
			<AdoptionDialog />
			{/* the timers float over every screen; cook mode (over everything) shows its own in its bar */}
			{!cook.open && <TimerDock />}
			<CookMode />
		</AppContext.Provider>
	);
}

function FolderLink({
	id,
	name,
	count,
	icon: Icon,
	route,
	actions,
	children,
}: {
	id: string;
	name: string;
	count: number;
	icon: React.ComponentType;
	route: Route;
	/** its context menu (right click, long press): the same as its «⋯» */
	actions?: MenuActionList;
	children?: React.ReactNode;
}) {
	const link = (
		<a href={href(`recipes/${id}`)}>
			<Icon />
			<span>{name}</span>
		</a>
	);
	return (
		<SidebarMenuItem>
			<SidebarMenuButton asChild isActive={route.name === "recipes" && route.param === id} tooltip={name}>
				{actions ? <ActionContextMenu actions={withOpenInNewTab(`recipes/${id}`, actions)}>{link}</ActionContextMenu> : link}
			</SidebarMenuButton>
			{/* the «⋯» takes the count's place whenever it shows: hover, focus (after a click), its menu open, and always on
			    touch-sized screens */}
			<SidebarMenuBadge
				variant="secondary"
				className={cn(
					children &&
						"max-md:opacity-0 group-focus-within/menu-item:opacity-0 group-hover/menu-item:opacity-0 group-has-[[data-state=open]]/menu-item:opacity-0",
				)}
			>
				{count}
			</SidebarMenuBadge>
			{children}
		</SidebarMenuItem>
	);
}

/** mobile: sections as bottom tabs (like the apps); folders, tags and account stay in the side menu */
function BottomTabs({
	items,
	active,
}: {
	items: { id: string; label: string; icon: React.ComponentType<{ className?: string }>; badge?: string }[];
	active: (id: string) => boolean;
}) {
	return (
		<nav
			aria-label={t("library.nav.sections")}
			// ds-check-ignore: the iPhone safe area (home indicator) can only be read with env()
			className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
		>
			<ul className="mx-auto flex h-16 max-w-lg items-stretch">
				{items.map((item) => {
					const on = active(item.id);
					return (
						<li key={item.id} className="flex-1">
							<a
								href={href(item.id)}
								aria-current={on ? "page" : undefined}
								className={cn(
									"relative flex h-full flex-col items-center justify-center gap-0.5 text-xs font-medium text-muted-foreground transition-colors",
									on && "text-primary",
								)}
							>
								<span className="relative">
									<item.icon className="size-6" />
									{item.badge && (
										<span className="absolute -top-1.5 left-4 min-w-4 rounded-full bg-primary px-1 text-center text-xs leading-4 font-semibold text-primary-foreground tabular-nums">
											{item.badge}
										</span>
									)}
								</span>
								<span className="max-w-full truncate px-1">{item.label}</span>
							</a>
						</li>
					);
				})}
			</ul>
		</nav>
	);
}

/** A folder in the collapsed sidebar's «Folders» menu */
function CollapsedLink({ to, icon: Icon, name, count }: { to: string; icon: React.ComponentType; name: string; count: number }) {
	return (
		<DropdownMenuItem asChild>
			<a href={href(to)}>
				<Icon />
				<span className="flex-1 truncate">{name}</span>
				<span className="text-muted-foreground tabular-nums">{count}</span>
			</a>
		</DropdownMenuItem>
	);
}

/** what a folder or a tag in the sidebar offers, in its «⋯» and its context menu: rename (or edit) and delete (the recipes stay) */
function itemActions(onRename: () => void, onDelete: () => void, renameLabel: string, deleteLabel: string): MenuActionList {
	return [
		{ label: renameLabel, icon: <IconPencil />, onSelect: onRename },
		{ type: "separator" },
		{ label: deleteLabel, icon: <IconTrash />, variant: "destructive", onSelect: onDelete },
	];
}

/** a context menu on a link replaces the browser's, so it keeps «Open in new tab» */
function withOpenInNewTab(path: string, actions: MenuActionList): MenuActionList {
	return [{ label: t("common.openInNewTab"), icon: <IconExternalLink />, href: href(path), newTab: true }, { type: "separator" }, ...actions];
}

/** «⋯» on a folder or a tag in the sidebar */
function ItemMenu({ label, actions }: { label: string; actions: MenuActionList }) {
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<SidebarMenuAction showOnHover aria-label={t("library.itemOptions", { name: label })}>
					<IconDots />
				</SidebarMenuAction>
			</DropdownMenuTrigger>
			<DropdownMenuContent side="right" align="start">
				<DropdownMenuActions actions={actions} />
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

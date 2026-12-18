import * as React from "react";
import { IconDeviceDesktop, IconLogout, IconMoon, IconSelector, IconSun } from "@tabler/icons-react";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import { segmentedClass } from "../lib/classes";
import type { Mode } from "../lib/mode";
import { useMode } from "./Mode";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "./ui/sidebar";

/**
 * The account row at the foot of an app sidebar (in `SidebarFooter`) and its
 * menu: the signed-in person's avatar, name and email; folded to icons, only
 * the avatar. The menu shows who it is, then the app's own items (`children`:
 * `DropdownMenuItem`s, e.g. a link with `asChild`), the light · system · dark
 * choice (`modeToggle`: a "Theme" row with a segmented choice of three icons,
 * menu radio items bound to the mode store, so the arrow keys reach them) and "Sign out" (`onSignOut`). Presentational: the app passes
 * the user and the handlers.
 *
 *   <SidebarFooter>
 *     <SidebarUser user={{ name, email, avatarUrl }} modeToggle onSignOut={signOut}>
 *       <DropdownMenuItem asChild><a href="/profile"><IconUser />Profile</a></DropdownMenuItem>
 *     </SidebarUser>
 *   </SidebarFooter>
 */

export type SidebarUserLabels = {
	/** the trigger's accessible name, before the person's name ("Account: Lucía García") */
	account: string;
	/** the heading of the light · system · dark choice */
	theme: string;
	light: string;
	system: string;
	dark: string;
	signOut: string;
};

const LABELS: SidebarUserLabels = {
	account: "Account",
	theme: "Theme",
	light: "Light",
	system: "System",
	dark: "Dark",
	signOut: "Sign out",
};

const MODE_ICONS: Record<Mode, React.ComponentType<{ className?: string }>> = {
	light: IconSun,
	system: IconDeviceDesktop,
	dark: IconMoon,
};

export type SidebarUserData = {
	name: string;
	email?: string;
	/** a third line in the menu header (an email, a role…) */
	subtitle?: string;
	/** the picture; without one (or if it fails to load) the initials show */
	avatarUrl?: string;
	/** shown instead of the initials when there is no picture (e.g. a user icon while signed out) */
	icon?: React.ReactNode;
};

/** up to two initials: the first letters of the first two words of the name, else the email's first letter */
function initials({ name, email }: SidebarUserData): string {
	const fromName = name
		.trim()
		.split(/\s+/)
		.slice(0, 2)
		.map((w) => w[0] ?? "")
		.join("");
	return (fromName || email?.trim()[0] || "?").toUpperCase();
}

function UserAvatar({ user }: { user: SidebarUserData }) {
	return (
		<Avatar size="sm">
			{user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" referrerPolicy="no-referrer" />}
			<AvatarFallback>{user.icon ?? initials(user)}</AvatarFallback>
		</Avatar>
	);
}

/** the name over the email (and the subtitle in the menu), truncated to the row */
function UserText({ user, subtitle = false }: { user: SidebarUserData; subtitle?: boolean }) {
	return (
		<span className="grid flex-1 text-left text-sm leading-tight">
			<span className="truncate font-semibold text-navy">{user.name}</span>
			{user.email && <span className="truncate text-xs font-normal text-muted">{user.email}</span>}
			{subtitle && user.subtitle && <span className="truncate text-xs font-normal text-muted">{user.subtitle}</span>}
		</span>
	);
}

export function SidebarUser({
	user,
	children,
	modeToggle = false,
	onSignOut,
	signingOut = false,
	labels,
	className,
}: {
	/** who is signed in */
	user: SidebarUserData;
	/** the app's own menu items (`DropdownMenuItem`s), between the header and the theme row */
	children?: React.ReactNode;
	/** show the light · system · dark choice (needs `ModeProvider` to be remembered) */
	modeToggle?: boolean;
	/** shows "Sign out" and is called when it is picked */
	onSignOut?: () => void;
	/** "Sign out" is disabled while this is true */
	signingOut?: boolean;
	/** the built-in words, in the app's language (English by default) */
	labels?: Partial<SidebarUserLabels>;
	className?: string;
}) {
	const l = { ...LABELS, ...labels };
	const { isMobile } = useSidebar();
	const { mode, setMode } = useMode();
	const hasChildren = React.Children.toArray(children).length > 0;
	const themeId = React.useId();

	return (
		<SidebarMenu className={className}>
			<SidebarMenuItem>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<SidebarMenuButton
							size="lg"
							tooltip={user.name}
							aria-label={`${l.account}: ${user.name}`}
							// folded: the avatar (1.75rem) centred in the 2rem row by its padding, not by
							// justify-center — the name and the chevron stay in the row while they fade
							// out (they overflow it), and centring would push the avatar off to the left
							// ds-check-ignore: the folded row's padding is for a 1rem icon; the avatar needs its own
							className="group-data-[collapsible=icon]:p-0.5!"
						>
							<UserAvatar user={user} />
							<UserText user={user} />
							<IconSelector className="ml-auto" />
						</SidebarMenuButton>
					</DropdownMenuTrigger>
					<DropdownMenuContent
						side={isMobile ? "bottom" : "right"}
						align="end"
						// at least as wide as the row it opens from (the folded row is only the avatar)
						className="w-(--radix-dropdown-menu-trigger-width) min-w-56"
					>
						<DropdownMenuLabel>
							<span className="flex items-center gap-2">
								<UserAvatar user={user} />
								<UserText user={user} subtitle />
							</span>
						</DropdownMenuLabel>
						{hasChildren && (
							<>
								<DropdownMenuSeparator />
								<DropdownMenuGroup>{children}</DropdownMenuGroup>
							</>
						)}
						{modeToggle && (
							<>
								<DropdownMenuSeparator />
								{/* one row: the word, and the three modes as a segmented choice on the
								    right; they are menu radio items, so the arrow keys reach them */}
								<div data-slot="sidebar-user-theme" className="flex items-center justify-between gap-group">
									<span id={themeId} className="text-sm font-medium text-ink">
										{l.theme}
									</span>
									<DropdownMenuPrimitive.RadioGroup
										value={mode}
										onValueChange={(v) => setMode(v as Mode)}
										aria-labelledby={themeId}
										className={segmentedClass("md")}
									>
										{(["light", "system", "dark"] as Mode[]).map((m) => {
											const Icon = MODE_ICONS[m];
											return (
												<DropdownMenuPrimitive.RadioItem
													key={m}
													value={m}
													aria-label={l[m]}
													title={l[m]}
													// the menu stays open, so the change can be seen (and undone)
													onSelect={(e) => e.preventDefault()}
													className="segmented-option outline-none data-[highlighted]:text-navy"
												>
													<Icon className="size-4" />
												</DropdownMenuPrimitive.RadioItem>
											);
										})}
									</DropdownMenuPrimitive.RadioGroup>
								</div>
							</>
						)}
						{onSignOut && (
							<>
								<DropdownMenuSeparator />
								<DropdownMenuItem onSelect={() => onSignOut()} disabled={signingOut}>
									<IconLogout />
									{l.signOut}
								</DropdownMenuItem>
							</>
						)}
					</DropdownMenuContent>
				</DropdownMenu>
			</SidebarMenuItem>
		</SidebarMenu>
	);
}

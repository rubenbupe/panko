import * as React from "react";
import {
	IconAlertTriangle,
	IconCheck,
	IconCloudCheck,
	IconCloudOff,
	IconCloudUpload,
	IconHome,
	IconLogin,
	IconPlus,
	IconRefresh,
	IconUser,
	IconUserCircle,
	IconUserPlus,
	IconUsers,
} from "@tabler/icons-react";
import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
	Field,
	Input,
	RadioGroup,
	RadioGroupItem,
	SettingRow,
	SidebarUser,
	Stack,
	toast,
} from "@panko/ui/react";
import { compareText, t } from "../i18n";
import { sidebarUserLabels } from "../i18n/ds";
import { tr } from "../i18n/rich";
import { href, go } from "../router";
import { chooseSpace, isOnlineSession, useActiveSpace, useSession, useSpaces } from "../data/session";
import { adoptLocal, refreshSpaces, signOut, syncAll, usePendingSync, useSyncStatus } from "../data/sync";
import { setAdoptionPrompt, useAdoptionPrompt } from "../data/auth";
import { api, errorMessage, type Space } from "../data/api";
import { dateTime } from "../parts/spaces";
import { SignOutDialog } from "../screens/Account";

/** Mobile has no sidebar: the active space is switched from this button in the screen bar (like the apps). Hidden with one space. */
export function SpaceSwitcher() {
	const session = useSession();
	const spaces = useSpaces();
	const active = useActiveSpace();
	if (!session || spaces.length < 2) return null;
	const personal = (s: Space) => s.kind === "personal";
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button variant="outline" size="icon" aria-label={t("account.space.switcher", { name: active?.name ?? "" })} data-testid="space-switcher">
					{active && !personal(active) ? <IconUsers /> : <IconUser />}
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="min-w-56">
				<DropdownMenuLabel>{t("account.spaces")}</DropdownMenuLabel>
				{[...spaces]
					.sort((a, b) => Number(personal(b)) - Number(personal(a)) || compareText(a.name, b.name))
					.map((s) => (
						<DropdownMenuItem key={s.id} onSelect={() => void chooseSpace(s.id)}>
							{personal(s) ? <IconHome /> : <IconUsers />}
							<span className="flex-1 truncate">{s.name}</span>
							{s.id === active?.id && <IconCheck />}
						</DropdownMenuItem>
					))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** The only account bits in the sidebar: who you are, the active space, sync, sign in and sign out */
export function AccountMenu() {
	const session = useSession();
	const spaces = useSpaces();
	const active = useActiveSpace();
	const status = useSyncStatus();
	const pending = usePendingSync();
	const [creating, setCreating] = React.useState(false);
	const [leaving, setLeaving] = React.useState(false);
	const personal = (s: Space) => s.kind === "personal";

	if (!session)
		return (
			<SidebarUser user={{ name: t("account.myAccount"), icon: <IconUser /> }} modeToggle labels={sidebarUserLabels()}>
				<DropdownMenuItem asChild>
					<a href={href("sign-in")}>
						<IconLogin />
						{t("account.signIn")}
					</a>
				</DropdownMenuItem>
				<DropdownMenuItem asChild>
					<a href={href("sign-in/register")}>
						<IconUserPlus />
						{t("account.createAccount")}
					</a>
				</DropdownMenuItem>
			</SidebarUser>
		);

	const sync = syncLabel(session.revoked ? "revoked" : status.state, pending.pending);
	return (
		<>
			<SidebarUser user={{ name: session.name, email: session.email }} modeToggle onSignOut={() => setLeaving(true)} labels={sidebarUserLabels()}>
				{spaces.length > 0 && (
					<DropdownMenuGroup>
						<DropdownMenuLabel>{t("account.spaces")}</DropdownMenuLabel>
						{[...spaces]
							.sort((a, b) => Number(personal(b)) - Number(personal(a)) || compareText(a.name, b.name))
							.map((s) => (
								<DropdownMenuItem key={s.id} onSelect={() => void chooseSpace(s.id)} data-testid={`space-${s.id}`}>
									{personal(s) ? <IconHome /> : <IconUsers />}
									<span className="flex-1 truncate">{s.name}</span>
									{s.id === active?.id && <IconCheck />}
								</DropdownMenuItem>
							))}
						{isOnlineSession(session) && (
							<DropdownMenuItem onSelect={() => setCreating(true)}>
								<IconPlus />
								{t("account.space.new")}
							</DropdownMenuItem>
						)}
					</DropdownMenuGroup>
				)}
				<DropdownMenuSeparator />
				{session.revoked ? (
					<DropdownMenuItem asChild>
						<a href={href("sign-in")}>
							<IconAlertTriangle />
							{t("account.signInAgain")}
						</a>
					</DropdownMenuItem>
				) : (
					<DropdownMenuItem onSelect={(e) => (e.preventDefault(), void syncAll({ refreshSpaces: true }))} data-testid="sync-status">
						{sync.icon}
						<span className="flex-1">{status.state === "idle" && !pending.pending ? t("account.sync.now") : sync.label}</span>
					</DropdownMenuItem>
				)}
				<DropdownMenuItem asChild>
					<a href={href("account")}>
						<IconUserCircle />
						{t("common.account")}
					</a>
				</DropdownMenuItem>
			</SidebarUser>
			<NewSpaceDialog open={creating} onClose={() => setCreating(false)} />
			<SignOutDialog open={leaving} onOpenChange={setLeaving} />
		</>
	);
}

export function NewSpaceDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated?: (s: Space) => void }) {
	const [name, setName] = React.useState("");
	const [busy, setBusy] = React.useState(false);
	React.useEffect(() => {
		if (open) setName("");
	}, [open]);
	return (
		<Dialog open={open} onOpenChange={(o) => !o && onClose()}>
			<DialogContent closeLabel={t("common.close")} size="sm">
				<form
					onSubmit={async (e) => {
						e.preventDefault();
						setBusy(true);
						try {
							const s = await api<Space>("/v1/spaces", { method: "POST", body: { name: name.trim() } });
							await refreshSpaces();
							await chooseSpace(s.id);
							void syncAll();
							toast(t("account.space.created", { name: s.name }), { description: t("account.space.createdHint") });
							onCreated?.(s);
							onClose();
						} catch (err) {
							toast(errorMessage(err, t("account.space.createFailed")));
						} finally {
							setBusy(false);
						}
					}}
				>
					<DialogHeader>
						<DialogTitle>{t("account.space.newShared")}</DialogTitle>
					</DialogHeader>
					<DialogBody>
						<Field label={t("account.name")} htmlFor="new-space-name">
							<Input id="new-space-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("account.space.namePlaceholder")} maxLength={100} required autoFocus />
						</Field>
					</DialogBody>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={onClose}>
							{t("common.cancel")}
						</Button>
						<Button type="submit" loading={busy} disabled={!name.trim()}>
							{t("account.space.create")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

export function syncLabel(state: string, pending: number): { label: string; icon: React.ReactNode } {
	switch (state) {
		case "revoked":
			return { label: t("account.sync.revoked"), icon: <IconAlertTriangle /> };
		case "syncing":
			return { label: t("account.sync.syncing"), icon: <IconRefresh className="animate-spin" /> };
		case "offline":
			return { label: pending ? t("account.sync.offlinePending", { count: pending }) : t("common.offline"), icon: <IconCloudOff /> };
		case "error":
			return { label: t("account.sync.error"), icon: <IconAlertTriangle /> };
		default:
			return pending ? { label: t("account.sync.pending", { count: pending }), icon: <IconCloudUpload /> } : { label: t("account.sync.synced"), icon: <IconCloudCheck /> };
	}
}

/** 401 device_revoked (AR §5.10): notice with «Sign in» or «Continue without an account» */
export function RevokedBanner() {
	const session = useSession();
	const [busy, setBusy] = React.useState(false);
	if (!session?.revoked) return null;
	return (
		<div className="px-page pt-page">
			<Alert variant="warning">
				<IconAlertTriangle />
				<AlertTitle>{t("account.revoked.title")}</AlertTitle>
				<AlertDescription>
					<Stack gap="item">
						<span>{t("account.revoked.banner")}</span>
						<Stack direction="row" gap="item" wrap>
							<Button size="sm" asChild>
								<a href={href("sign-in")}>{t("common.signIn")}</a>
							</Button>
							<Button
								size="sm"
								variant="outline"
								loading={busy}
								onClick={async () => {
									setBusy(true);
									await signOut(true);
									setBusy(false);
									toast(t("account.revoked.continued"), { description: t("account.revoked.continuedBody") });
								}}
							>
								{t("account.continueWithout")}
							</Button>
						</Stack>
					</Stack>
				</AlertDescription>
			</Alert>
		</div>
	);
}

/** first sign-in with data already in this browser (AR §5.9) */
export function AdoptionDialog() {
	const prompt = useAdoptionPrompt();
	const session = useSession();
	const spaces = useSpaces();
	const personal = spaces.find((s) => s.id === session?.personalSpaceId);
	const [dest, setDest] = React.useState<string>("");
	const [busy, setBusy] = React.useState(false);
	React.useEffect(() => {
		if (prompt) setDest(session?.personalSpaceId ?? "");
	}, [prompt, session?.personalSpaceId]);
	if (!session) return null;
	const what = prompt?.recipes ? t("account.adopt.recipes", { count: prompt.recipes }) : t("account.adopt.items", { count: prompt?.total ?? 0 });
	return (
		<Dialog open={!!prompt} onOpenChange={(o) => !o && !busy && setAdoptionPrompt(null)}>
			<DialogContent closeLabel={t("common.close")} size="md">
				<DialogHeader>
					<DialogTitle>{t("account.adopt.title")}</DialogTitle>
					<DialogDescription>
						{t("account.adopt.body", { what })}
					</DialogDescription>
				</DialogHeader>
				{prompt?.inviteSpace && personal && (
					<DialogBody>
						<Field label={t("account.adopt.where")}>
							<RadioGroup value={dest} onValueChange={setDest}>
								<label className="flex items-center gap-2">
									<RadioGroupItem value={personal.id} />
									{t("account.adopt.personal", { name: personal.name })}
								</label>
								<label className="flex items-center gap-2">
									<RadioGroupItem value={prompt.inviteSpace.id} />
									{prompt.inviteSpace.name}
								</label>
							</RadioGroup>
						</Field>
					</DialogBody>
				)}
				<DialogFooter>
					<Button variant="outline" onClick={() => setAdoptionPrompt(null)} disabled={busy}>
						{t("account.adopt.notNow")}
					</Button>
					<Button
						loading={busy}
						data-testid="adopt-local"
						onClick={async () => {
							setBusy(true);
							try {
								const target = dest || session.personalSpaceId;
								await chooseSpace(target);
								await adoptLocal(target);
								toast(t("account.adopt.uploading"));
								setAdoptionPrompt(null);
								go("recipes");
							} finally {
								setBusy(false);
							}
						}}
					>
						{t("account.adopt.upload")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

const ISSUES = ["invalid_record", "incomplete_record", "unknown_type", "unknown_field", "read_only_field", "clock_skew", "forbidden", "wrong_space"] as const;
const issueLabel = (reason: string) => (ISSUES.includes(reason as (typeof ISSUES)[number]) ? t(`account.issue.${reason as (typeof ISSUES)[number]}`) : reason);

/** Settings → Sync: actual state, last sync, pending changes and issues */
export function SyncDetails() {
	const session = useSession();
	const status = useSyncStatus();
	const pending = usePendingSync();
	if (!isOnlineSession(session)) return null;
	const { label } = syncLabel(status.state, pending.pending);
	const description = [
		label,
		status.lastSyncAt ? t("account.sync.last", { when: dateTime(status.lastSyncAt) }) : t("account.sync.never"),
		status.realtime ? t("account.sync.realtime") : "",
	]
		.filter(Boolean)
		.join(" · ");
	const extra = status.error || pending.localOnly > 0 || pending.issues.length > 0;
	return (
		<SettingRow
			label={t("account.sync.title")}
			description={<span data-testid="sync-details">{description}</span>}
			control={
				<Button size="sm" variant="outline" loading={status.state === "syncing"} onClick={() => void syncAll({ refreshSpaces: true })}>
					<IconRefresh />
					{t("account.sync.now")}
				</Button>
			}
		>
			{extra && (
				<Stack gap="item">
					{status.error && <p className="text-sm text-destructive">{status.error}</p>}
					{pending.localOnly > 0 && (
						<p className="text-sm text-muted">
							{tr("account.sync.localOnly", {
								count: pending.localOnly,
								link: (
									<a className="underline" href={href("account")}>
										{t("account.sync.localOnlyLink", { count: pending.localOnly })}
									</a>
								),
							})}
						</p>
					)}
					{pending.issues.length > 0 && (
						<Alert variant="warning">
							<IconAlertTriangle />
							<AlertTitle>{t("account.sync.issues", { count: pending.issues.length })}</AlertTitle>
							<AlertDescription>
								<ul className="grid">
									{pending.issues.slice(0, 10).map((i) => (
										<li key={`${i.type}:${i.id}`}>
											{t("account.sync.issue", { title: i.title, reason: issueLabel(i.issue.reason) })}
										</li>
									))}
								</ul>
							</AlertDescription>
						</Alert>
					)}
				</Stack>
			)}
		</SettingRow>
	);
}

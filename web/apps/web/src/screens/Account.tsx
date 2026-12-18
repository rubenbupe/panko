import * as React from "react";
import {
	IconCloudUpload,
	IconDeviceDesktop,
	IconDeviceMobile,
	IconDoorExit,
	IconDownload,
	IconKey,
	IconLink,
	IconLogout,
	IconMailForward,
	IconPlugConnected,
	IconPlus,
	IconRefresh,
	IconShieldCheck,
	IconTrash,
	IconUserMinus,
	IconUsers,
} from "@tabler/icons-react";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	Badge,
	Button,
	Checkbox,
	CopyField,
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
	Fact,
	Facts,
	Field,
	Input,
	Item,
	ItemActions,
	ItemContent,
	ItemDescription,
	ItemGroup,
	ItemMedia,
	ItemTitle,
	NativeSelect,
	NativeSelectOption,
	Page,
	Section,
	SegmentedChoice,
	SettingRow,
	SettingsGroup,
	Skeleton,
	Stack,
	Switch,
	Tabs,
	TabsList,
	TabsTrigger,
	toast,
} from "@panko/ui/react";
import { formatNumber, formatTime, t } from "../i18n";
import { copyLabels, factLabels } from "../i18n/ds";
import { PersonAvatar } from "../parts/common";
import { ScreenBar } from "../parts/ScreenBar";
import { SignInPrompt } from "../parts/SignInPrompt";
import { dateOnly, dateTime, roleHint, roleLabel } from "../parts/spaces";
import { go } from "../router";
import {
	api,
	apiFetch,
	ApiError,
	errorMessage,
	type AdminStats,
	type AdminUser,
	type Connection,
	type Device,
	type Invite,
	type Member,
	type Role,
	type SignupInvite,
	type Space,
	type User,
} from "../data/api";
import { chooseSpace, isOnlineSession, updateUser, useActiveSpace, useCapabilities, useSession, useSpaces, type Session } from "../data/session";
import { adoptLocal, localOnlyCounts, refreshSpaces, signOut, stopSync, syncAll, usePendingSync } from "../data/sync";
import { resendVerification } from "../data/auth";
import { download } from "../data/backup";
import { pankoArchiveName } from "@panko/core/importers";
import { NewSpaceDialog } from "../shell/AccountWidgets";

const TABS = [
	{ id: "profile", label: () => t("account.tab.profile") },
	{ id: "spaces", label: () => t("account.spaces") },
	{ id: "devices", label: () => t("account.tab.devices") },
	{ id: "connections", label: () => t("account.tab.connections") },
	{ id: "admin", label: () => t("account.tab.admin"), admin: true },
] as const;

/** Account (AR §6.4–6.5, §6.11): profile, shared spaces, devices, MCP connections and administration */
export function Account({ section }: { section?: string }) {
	const session = useSession();
	const tabs = TABS.filter((x) => !("admin" in x) || session?.isAdmin);
	const tab = tabs.some((x) => x.id === section) ? section! : "profile";
	return (
		<>
			<ScreenBar>{t("common.account")}</ScreenBar>
			<Page>
				{!session ? (
					<SignInPrompt
						title={t("account.prompt.title")}
						description={t("account.prompt.description")}
					/>
				) : (
					<Stack gap="section">
						<Tabs value={tab} onValueChange={(v) => go(v === "profile" ? "account" : `account/${v}`)}>
							<TabsList variant="line" aria-label={t("account.tabs")}>
								{tabs.map((x) => (
									<TabsTrigger key={x.id} value={x.id}>
										{x.label()}
									</TabsTrigger>
								))}
							</TabsList>
						</Tabs>
						{tab === "profile" && <Profile session={session} />}
						{tab === "spaces" && <Spaces session={session} />}
						{tab === "devices" && <Devices session={session} />}
						{tab === "connections" && <Connections session={session} />}
						{tab === "admin" && session.isAdmin && <Admin session={session} />}
					</Stack>
				)}
			</Page>
		</>
	);
}

function Offline({ session }: { session: Session }) {
	if (isOnlineSession(session)) return null;
	return <p className="text-sm text-muted">{t("account.offline")}</p>;
}

/** loads with the usual pattern: data, error and reload */
function useLoad<T>(fn: () => Promise<T>, deps: React.DependencyList) {
	const [data, setData] = React.useState<T | null>(null);
	const [error, setError] = React.useState<string | null>(null);
	const [tick, setTick] = React.useState(0);
	React.useEffect(() => {
		let live = true;
		setError(null);
		fn().then(
			(d) => live && setData(d),
			(e) => live && setError(errorMessage(e)),
		);
		return () => {
			live = false;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [...deps, tick]);
	return { data, error, reload: () => setTick((n) => n + 1), setData };
}

async function patchMe(body: Partial<Pick<User, "name" | "units" | "defaultSpaceId">>, ok: string) {
	try {
		const u = await api<User>("/v1/me", { method: "PATCH", body });
		await updateUser(u);
		toast(ok);
	} catch (e) {
		toast(errorMessage(e, t("account.saveFailed")));
	}
}

/* ================================================================== profile */

function Profile({ session }: { session: Session }) {
	const online = isOnlineSession(session);
	const caps = useCapabilities();
	const pending = usePendingSync();
	const [name, setName] = React.useState(session.name);
	const [pw, setPw] = React.useState({ current: "", next: "" });
	const [busy, setBusy] = React.useState<string | null>(null);
	const [leaving, setLeaving] = React.useState(false);
	const quota = caps?.capabilities.ai.quota;

	return (
		<Stack gap="section">
			<Section title={t("account.yourAccount")}>
				<div className="flex flex-wrap items-center gap-group">
					<PersonAvatar name={session.name} size="md" />
					<Facts columns={2} size="sm">
						<Fact labels={factLabels()} label={t("account.email")} value={session.email} />
						<Fact labels={factLabels()} label={t("account.server")} value={session.serverUrl} />
					</Facts>
					{session.emailVerified ? (
						<Badge variant="success">{t("account.emailVerified")}</Badge>
					) : (
						<Stack direction="row" gap="item" align="center">
							<Badge variant="warning">{t("account.emailUnverified")}</Badge>
							{online && (
								<Button size="sm" variant="outline" loading={busy === "verify"} onClick={async () => {
									setBusy("verify");
									await resendVerification().then(() => toast(t("account.verify.sent")), (e) => toast(errorMessage(e)));
									setBusy(null);
								}}>
									<IconMailForward />
									{t("account.verify.resend")}
								</Button>
							)}
						</Stack>
					)}
				</div>
			</Section>
			<Offline session={session} />
			<SettingsGroup title={t("account.tab.profile")}>
				<SettingRow
					label={t("account.name")}
					description={t("account.profile.nameDescription")}
					htmlFor="profile-name"
					control={
						<form
							className="flex gap-2"
							onSubmit={async (e) => {
								e.preventDefault();
								setBusy("name");
								await patchMe({ name: name.trim() }, t("account.profile.nameSaved"));
								setBusy(null);
							}}
						>
							<Input id="profile-name" size="sm" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} disabled={!online} />
							<Button size="sm" type="submit" variant="outline" loading={busy === "name"} disabled={!online || !name.trim() || name.trim() === session.name}>
								{t("common.save")}
							</Button>
						</form>
					}
				/>
				<SettingRow
					label={t("account.profile.units")}
					description={t("account.profile.unitsDescription")}
					control={
						<SegmentedChoice
							size="sm"
							aria-label={t("account.profile.units")}
							value={session.units}
							onValueChange={(v) => online && void patchMe({ units: v as "metric" | "imperial" }, t("account.profile.unitsSaved"))}
							options={[
								{ value: "metric", label: t("settings.units.metric") },
								{ value: "imperial", label: t("settings.units.imperial") },
							]}
						/>
					}
				/>
				{quota?.ai && quota.ai.limit !== null && (
					<SettingRow
						label={t("account.profile.aiToday")}
						description={t("account.profile.aiResets", { time: formatTime(quota.ai.resetAt) })}
						control={<Badge variant="outline">{t("account.profile.aiUsed", { used: quota.ai.used, limit: quota.ai.limit })}</Badge>}
					/>
				)}
			</SettingsGroup>

			{pending.localOnly > 0 && online && (
				<SettingsGroup title={t("account.local.title")} icon={<IconCloudUpload />}>
					<SettingRow
						label={t("account.local.count", { count: pending.localOnly })}
						description={t("account.local.description")}
						control={
							<Button size="sm" loading={busy === "adopt"} onClick={async () => {
								setBusy("adopt");
								await chooseSpace(session.personalSpaceId);
								await adoptLocal(session.personalSpaceId);
								setBusy(null);
								toast(localOnlyCounts().recipes === 0 ? t("account.local.uploaded") : t("account.local.uploading"));
							}}>
								<IconCloudUpload />
								{t("account.local.upload")}
							</Button>
						}
					/>
				</SettingsGroup>
			)}

			{online && (
				<form
					onSubmit={async (e) => {
						e.preventDefault();
						setBusy("pw");
						try {
							await api("/v1/auth/password/change", { method: "POST", body: { currentPassword: pw.current, newPassword: pw.next } });
							setPw({ current: "", next: "" });
							toast(t("account.password.changed"), { description: t("account.password.changedBody") });
						} catch (err) {
							toast(errorMessage(err, t("account.password.changeFailed")));
						} finally {
							setBusy(null);
						}
					}}
				>
					<SettingsGroup title={t("account.password")} icon={<IconKey />} footer={t("account.password.footer")}>
						<SettingRow label={t("account.password.current")} htmlFor="pw-current" control={<Input id="pw-current" size="sm" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} required />} />
						<SettingRow
							label={t("account.password.newShort")}
							htmlFor="pw-next"
							description={t("account.register.passwordHint")}
							control={<Input id="pw-next" size="sm" type="password" autoComplete="new-password" minLength={10} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} required />}
						/>
						<SettingRow label="" control={<Button size="sm" type="submit" variant="outline" loading={busy === "pw"}>{t("account.password.change")}</Button>} />
					</SettingsGroup>
				</form>
			)}

			{online && <YourData />}

			<Section divided title={t("account.session")}>
				<Button variant="outline" onClick={() => setLeaving(true)} className="self-start" data-testid="sign-out">
					<IconLogout />
					{t("common.signOut")}
				</Button>
			</Section>
			<SignOutDialog open={leaving} onOpenChange={setLeaving} />
		</Stack>
	);
}

/**
 * Your data: download what the server keeps for the active space (`GET /v1/me/export`, a `.panko` archive) and delete
 * the account on the server (`DELETE /v1/me`), asking for the password and an explicit acknowledgement.
 */
function YourData() {
	const space = useActiveSpace();
	const [downloading, setDownloading] = React.useState(false);
	const [deleting, setDeleting] = React.useState(false);
	const downloadData = async () => {
		setDownloading(true);
		try {
			const res = await apiFetch(`/v1/me/export${space ? `?spaceId=${encodeURIComponent(space.id)}` : ""}`);
			const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? pankoArchiveName();
			download(await res.blob(), name);
			toast(t("account.data.downloaded"));
		} catch (e) {
			toast(errorMessage(e));
		} finally {
			setDownloading(false);
		}
	};
	return (
		<SettingsGroup title={t("account.data.title")} icon={<IconDownload />}>
			<SettingRow
				label={t("account.data.download")}
				description={t("account.data.downloadDescription", { space: space?.name ?? "" })}
				control={
					<Button size="sm" variant="outline" loading={downloading} onClick={() => void downloadData()}>
						<IconDownload />
						{t("account.data.downloadAction")}
					</Button>
				}
			/>
			<SettingRow
				label={t("account.delete.title")}
				description={t("account.delete.description")}
				control={
					<Button size="sm" variant="destructive-outline" onClick={() => setDeleting(true)} data-testid="delete-account">
						<IconTrash />
						{t("account.delete.action")}
					</Button>
				}
			/>
			<DeleteAccountDialog open={deleting} onOpenChange={setDeleting} />
		</SettingsGroup>
	);
}

function DeleteAccountDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
	const [password, setPassword] = React.useState("");
	const [sure, setSure] = React.useState(false);
	const [busy, setBusy] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);
	// the account is gone on the server: ask, as signing out does, whether to keep a copy in this browser
	const [deleted, setDeleted] = React.useState(false);
	React.useEffect(() => {
		if (!open) return;
		setPassword("");
		setSure(false);
		setError(null);
		setDeleted(false);
	}, [open]);
	const confirm = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!password || !sure) return;
		setBusy(true);
		setError(null);
		try {
			await api("/v1/me", { method: "DELETE", body: { password }, quiet401: true });
		} catch (err) {
			setError(err instanceof ApiError && err.code === "transfer_ownership_required" ? t("account.delete.transferOwnership") : errorMessage(err));
			setBusy(false);
			return;
		}
		stopSync();
		setBusy(false);
		setDeleted(true);
	};
	const finish = async (keep: boolean) => {
		setBusy(true);
		try {
			// like signing out: with `keep`, the personal space's records stay local-only; the rest is removed
			await signOut(keep).catch(() => undefined);
			toast(t("account.delete.done"), { description: keep ? t("account.signOut.kept") : t("account.signOut.discarded") });
			go("recipes");
		} finally {
			setBusy(false);
			onOpenChange(false);
		}
	};
	if (deleted) {
		return (
			<AlertDialog open={open} onOpenChange={() => undefined}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("account.signOut.title")}</AlertDialogTitle>
						<AlertDialogDescription>{t("account.delete.keepBody")}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<Button variant="outline" disabled={busy} onClick={() => void finish(false)} data-testid="delete-account-discard">
							{t("account.signOut.discard")}
						</Button>
						<AlertDialogAction disabled={busy} onClick={(e) => (e.preventDefault(), void finish(true))} data-testid="delete-account-keep">
							{t("account.signOut.keep")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		);
	}
	return (
		<AlertDialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
			<AlertDialogContent>
				<form onSubmit={confirm} className="contents">
					<AlertDialogHeader>
						<AlertDialogTitle>{t("account.delete.confirmTitle")}</AlertDialogTitle>
						<AlertDialogDescription>{t("account.delete.confirmBody")}</AlertDialogDescription>
					</AlertDialogHeader>
					<Stack gap="group">
						<Field label={t("account.password.current")} htmlFor="delete-password">
							<Input id="delete-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
						</Field>
						<label className="flex items-start gap-2 text-sm text-body">
							<Checkbox checked={sure} onCheckedChange={(on) => setSure(on === true)} className="mt-0.5" />
							{t("account.delete.acknowledge")}
						</label>
						{error && <p className="text-sm text-destructive">{error}</p>}
					</Stack>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={busy}>{t("common.cancel")}</AlertDialogCancel>
						<Button type="submit" variant="destructive" loading={busy} disabled={!password || !sure} data-testid="delete-account-confirm">
							{t("account.delete.confirmAction")}
						</Button>
					</AlertDialogFooter>
				</form>
			</AlertDialogContent>
		</AlertDialog>
	);
}

/** AR §5.10: «Keep a copy of your recipes on this device?» */
export function SignOutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
	const [busy, setBusy] = React.useState(false);
	const leave = async (keep: boolean) => {
		setBusy(true);
		try {
			await signOut(keep);
			toast(t("account.signOut.done"), { description: keep ? t("account.signOut.kept") : t("account.signOut.discarded") });
			go("recipes");
		} finally {
			setBusy(false);
			onOpenChange(false);
		}
	};
	return (
		<AlertDialog open={open} onOpenChange={onOpenChange}>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>{t("account.signOut.title")}</AlertDialogTitle>
					<AlertDialogDescription>
						{t("account.signOut.body")}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel disabled={busy}>{t("common.cancel")}</AlertDialogCancel>
					<Button variant="outline" disabled={busy} onClick={() => void leave(false)} data-testid="sign-out-discard">
						{t("account.signOut.discard")}
					</Button>
					<AlertDialogAction disabled={busy} onClick={(e) => (e.preventDefault(), void leave(true))} data-testid="sign-out-keep">
						{t("account.signOut.keep")}
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

/* ================================================================== spaces */

function Spaces({ session }: { session: Session }) {
	const spaces = useSpaces();
	const active = useActiveSpace();
	const [selected, setSelected] = React.useState<string>(active?.id ?? session.personalSpaceId);
	const [creating, setCreating] = React.useState(false);
	const space = spaces.find((s) => s.id === selected) ?? spaces[0] ?? null;
	const online = isOnlineSession(session);
	return (
		<Stack gap="section">
			<Section
				title={t("account.spaces.title")}
				actions={
					online && (
						<Button size="sm" variant="outline" onClick={() => setCreating(true)}>
							<IconPlus />
							{t("account.space.new")}
						</Button>
					)
				}
			>
				<ItemGroup>
					{spaces.map((s) => (
						<Item key={s.id} asChild variant={s.id === space?.id ? "muted" : "outline"} size="sm">
							<button type="button" onClick={() => setSelected(s.id)} data-testid={`space-row-${s.id}`}>
								<ItemMedia variant="icon">{s.kind === "personal" ? <IconUsers /> : <IconUsers />}</ItemMedia>
								<ItemContent>
									<ItemTitle>
										{s.name}
										{s.id === active?.id && <Badge size="sm" variant="secondary">{t("account.space.active")}</Badge>}
									</ItemTitle>
									<ItemDescription>
										{s.kind === "personal" ? t("account.space.personal") : t("account.space.shared")} · {roleLabel(s.role)} · {t("account.space.members", { count: s.memberCount })}
									</ItemDescription>
								</ItemContent>
							</button>
						</Item>
					))}
				</ItemGroup>
			</Section>
			<Offline session={session} />
			{space && online && <SpaceDetail key={space.id} space={space} session={session} />}
			<NewSpaceDialog open={creating} onClose={() => setCreating(false)} onCreated={(s) => setSelected(s.id)} />
		</Stack>
	);
}

type SpaceFull = Space & { members: Member[] };

function SpaceDetail({ space, session }: { space: Space; session: Session }) {
	const detail = useLoad(() => api<SpaceFull>(`/v1/spaces/${space.id}`), [space.id, space.seq, space.memberCount]);
	// personal spaces can't be shared (the server refuses invites to them)
	const canInvite = space.kind !== "personal" && space.role !== "viewer";
	const invites = useLoad(() => (canInvite ? api<{ items: Invite[] }>(`/v1/spaces/${space.id}/invites`) : Promise.resolve({ items: [] })), [space.id]);
	const [inviting, setInviting] = React.useState(false);
	const [rename, setRename] = React.useState(space.name);
	const [confirm, setConfirm] = React.useState<null | { title: string; body: string; action: string; run: () => Promise<void> }>(null);
	const owner = space.role === "owner";
	const shared = space.kind === "shared";

	const act = async (fn: () => Promise<unknown>, ok: string) => {
		try {
			await fn();
			toast(ok);
			detail.reload();
			invites.reload();
			await refreshSpaces().catch(() => undefined);
		} catch (e) {
			toast(errorMessage(e));
		}
	};

	return (
		<Stack gap="section">
			<Section
				divided
				title={space.name}
				description={shared ? t("account.space.sharedSpace") : t("account.space.personalDescription")}
				actions={
					<Stack direction="row" gap="item">
						<Button size="sm" variant="outline" onClick={() => void chooseSpace(space.id).then(() => go("recipes"))}>
							{t("account.space.open")}
						</Button>
						{shared && !owner && (
							<Button
								size="sm"
								variant="outline"
								onClick={() =>
									setConfirm({
										title: t("account.space.leaveTitle", { name: space.name }),
										body: t("account.space.leaveBody"),
										action: t("account.space.leaveAction"),
										run: () => act(() => api(`/v1/spaces/${space.id}/members/me`, { method: "DELETE" }), t("account.space.left")),
									})
								}
							>
								<IconDoorExit />
								{t("account.space.leave")}
							</Button>
						)}
						{shared && owner && (
							<Button
								size="sm"
								variant="outline"
								onClick={() =>
									setConfirm({
										title: t("account.space.deleteTitle", { name: space.name }),
										body: t("account.space.deleteBody"),
										action: t("account.space.deleteAction"),
										run: () => act(() => api(`/v1/spaces/${space.id}`, { method: "DELETE" }), t("account.space.deleted")),
									})
								}
							>
								<IconTrash />
								{t("common.delete")}
							</Button>
						)}
					</Stack>
				}
			>
				{owner && (
					<form
						className="flex max-w-md gap-2"
						onSubmit={(e) => {
							e.preventDefault();
							void act(() => api(`/v1/spaces/${space.id}`, { method: "PATCH", body: { name: rename.trim() } }), t("account.space.renamed"));
						}}
					>
						<Input size="sm" aria-label={t("account.space.name")} value={rename} onChange={(e) => setRename(e.target.value)} maxLength={100} />
						<Button size="sm" variant="outline" type="submit" disabled={!rename.trim() || rename.trim() === space.name}>
							{t("common.rename")}
						</Button>
					</form>
				)}
			</Section>

			<Section title={t("account.members")}>
				{!detail.data && !detail.error && <Skeleton shape="block" />}
				{detail.error && <p className="text-sm text-destructive">{detail.error}</p>}
				<ItemGroup>
					{detail.data?.members.map((m) => {
						const me = m.userId === session.userId;
						return (
							<Item key={m.userId} variant="outline" size="sm" data-testid={`member-${m.email ?? m.userId}`}>
								<ItemMedia>
									<PersonAvatar name={m.name} size="sm" />
								</ItemMedia>
								<ItemContent>
									<ItemTitle>
										{m.name}
										{me && <Badge size="sm" variant="secondary">{t("account.members.you")}</Badge>}
									</ItemTitle>
									<ItemDescription>{[m.email, t("account.members.since", { date: dateOnly(m.joinedAt) })].filter(Boolean).join(" · ")}</ItemDescription>
								</ItemContent>
								<ItemActions>
									{owner && !me ? (
										<NativeSelect
											size="sm"
											aria-label={t("account.members.roleOf", { name: m.name })}
											value={m.role}
											onChange={(e) => void act(() => api(`/v1/spaces/${space.id}/members/${m.userId}`, { method: "PATCH", body: { role: e.target.value } }), t("account.members.roleChanged"))}
										>
											{(["owner", "editor", "viewer"] as Role[]).map((r) => (
												<NativeSelectOption key={r} value={r}>
													{roleLabel(r)}
												</NativeSelectOption>
											))}
										</NativeSelect>
									) : (
										<Badge variant="outline">{roleLabel(m.role)}</Badge>
									)}
									{owner && !me && shared && (
										<Button
											size="icon-sm"
											variant="ghost"
											aria-label={t("account.members.remove", { name: m.name })}
											onClick={() =>
												setConfirm({
													title: t("account.members.removeTitle", { name: m.name }),
													body: t("account.members.removeBody"),
													action: t("common.remove"),
													run: () => act(() => api(`/v1/spaces/${space.id}/members/${m.userId}`, { method: "DELETE" }), t("account.members.removed", { name: m.name })),
												})
											}
										>
											<IconUserMinus />
										</Button>
									)}
								</ItemActions>
							</Item>
						);
					})}
				</ItemGroup>
			</Section>

			{canInvite && (
				<Section
					title={t("account.invites")}
					actions={
						<Button size="sm" onClick={() => setInviting(true)} data-testid="new-invite">
							<IconLink />
							{t("account.invites.invite")}
						</Button>
					}
				>
					{invites.data && invites.data.items.length === 0 && <p className="text-sm text-muted">{t("account.invites.none")}</p>}
					<ItemGroup>
						{invites.data?.items.map((i) => (
							<Item key={i.id} variant="outline" size="sm">
								<ItemContent>
									<ItemTitle>
										{roleLabel(i.role)} · {t("account.invites.uses", { uses: i.uses, count: i.maxUses })}
									</ItemTitle>
									<ItemDescription>
										{t("account.invites.createdBy", { name: i.createdBy.name, date: dateTime(i.expiresAt) })}
									</ItemDescription>
								</ItemContent>
								<ItemActions>
									<Button size="sm" variant="ghost" onClick={() => void act(() => api(`/v1/spaces/${space.id}/invites/${i.id}`, { method: "DELETE" }), t("account.invites.revoked"))}>
										{t("account.invites.revoke")}
									</Button>
								</ItemActions>
							</Item>
						))}
					</ItemGroup>
				</Section>
			)}
			<InviteDialog space={space} open={inviting} onClose={() => setInviting(false)} onCreated={() => invites.reload()} />
			<AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
						<AlertDialogDescription>{confirm?.body}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
						<AlertDialogAction
							onClick={() => {
								const c = confirm;
								setConfirm(null);
								if (c) void c.run().then(() => syncAll({ refreshSpaces: true }));
							}}
						>
							{confirm?.action}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Stack>
	);
}

/** the web link for an invite: `/#/invite/{token}` (the server provides the `/i/{token}` one) */
export const webInviteUrl = (token: string) => `${window.location.origin}${window.location.pathname}#/invite/${encodeURIComponent(token)}`;

function InviteDialog({ space, open, onClose, onCreated }: { space: Space; open: boolean; onClose: () => void; onCreated: () => void }) {
	const [role, setRole] = React.useState<Role>("editor");
	const [days, setDays] = React.useState("7");
	const [uses, setUses] = React.useState("1");
	const [created, setCreated] = React.useState<Invite | null>(null);
	const [busy, setBusy] = React.useState(false);
	React.useEffect(() => {
		if (open) {
			setCreated(null);
			setRole("editor");
		}
	}, [open]);
	const roles: Role[] = space.role === "owner" ? ["owner", "editor", "viewer"] : ["editor", "viewer"];
	return (
		<Dialog open={open} onOpenChange={(o) => !o && onClose()}>
			<DialogContent closeLabel={t("common.close")} size="md">
				<DialogHeader>
					<DialogTitle>{t("account.invites.title", { name: space.name })}</DialogTitle>
					<DialogDescription>{created ? t("account.invites.copyNow") : t("account.invites.chooseRole")}</DialogDescription>
				</DialogHeader>
				<DialogBody>
					{created?.token ? (
						<Stack>
							<CopyField label={t("account.invites.link")} value={webInviteUrl(created.token)} labels={copyLabels()} toast />
							{created.url && <CopyField label={t("account.invites.appLink")} value={created.url} labels={copyLabels()} size="sm" />}
						</Stack>
					) : (
						<Stack>
							<Field label={t("account.invites.role")} htmlFor="invite-role" hint={roleHint(role)}>
								<NativeSelect id="invite-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
									{roles.map((r) => (
										<NativeSelectOption key={r} value={r}>
											{roleLabel(r)}
										</NativeSelectOption>
									))}
								</NativeSelect>
							</Field>
							<div className="grid grid-cols-2 gap-group">
								<Field label={t("account.invites.days")} htmlFor="invite-days">
									<Input id="invite-days" type="number" min={1} max={30} value={days} onChange={(e) => setDays(e.target.value)} />
								</Field>
								<Field label={t("account.invites.maxUses")} htmlFor="invite-uses">
									<Input id="invite-uses" type="number" min={1} max={50} value={uses} onChange={(e) => setUses(e.target.value)} />
								</Field>
							</div>
						</Stack>
					)}
				</DialogBody>
				<DialogFooter>
					{!created && (
						<Button variant="outline" onClick={onClose}>
							{t("common.cancel")}
						</Button>
					)}
					<Button
						loading={busy}
						data-testid={created ? undefined : "create-invite"}
						onClick={async () => {
							if (created) return onClose();
									setBusy(true);
									try {
										const hours = Math.min(720, Math.max(1, Math.round(Number(days) * 24) || 168));
										const maxUses = Math.min(50, Math.max(1, Math.round(Number(uses)) || 1));
										setCreated(await api<Invite>(`/v1/spaces/${space.id}/invites`, { method: "POST", body: { role, expiresInHours: hours, maxUses } }));
										onCreated();
									} catch (e) {
										toast(errorMessage(e, t("account.invites.createFailed")));
									} finally {
										setBusy(false);
									}
								}}
							>
								{created ? t("common.done") : t("account.invites.create")}
							</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

/* ================================================================== devices */

function Devices({ session }: { session: Session }) {
	const list = useLoad(() => (isOnlineSession(session) ? api<{ items: Device[] }>("/v1/me/devices") : Promise.resolve({ items: [] })), [session.revoked]);
	return (
		<Section title={t("account.devices.title")} description={t("account.devices.description")}>
			<Offline session={session} />
			{list.error && <p className="text-sm text-destructive">{list.error}</p>}
			<ItemGroup>
				{list.data?.items.map((d) => (
					<Item key={d.id} variant="outline" size="sm">
						<ItemMedia variant="icon">{d.platform === "web" ? <IconDeviceDesktop /> : <IconDeviceMobile />}</ItemMedia>
						<ItemContent>
							<ItemTitle>
								{d.name}
								{d.current && <Badge size="sm" variant="secondary">{t("account.devices.current")}</Badge>}
							</ItemTitle>
							<ItemDescription>
								{{ web: "Web", ios: "iPhone/iPad", android: "Android" }[d.platform]} · {t("account.lastUsed", { date: dateTime(d.lastSeenAt ?? d.createdAt) })}
							</ItemDescription>
						</ItemContent>
						{!d.current && (
							<ItemActions>
								<Button
									size="sm"
									variant="ghost"
									onClick={async () => {
										try {
											await api(`/v1/me/devices/${d.id}`, { method: "DELETE" });
											toast(t("account.devices.signedOut", { name: d.name }));
											list.reload();
										} catch (e) {
											toast(errorMessage(e));
										}
									}}
								>
									{t("common.signOut")}
								</Button>
							</ItemActions>
						)}
					</Item>
				))}
			</ItemGroup>
		</Section>
	);
}

/* ================================================================== MCP connections */

function Connections({ session }: { session: Session }) {
	const caps = useCapabilities();
	const spaces = useSpaces();
	const list = useLoad(() => (isOnlineSession(session) ? api<{ items: Connection[] }>("/v1/me/connections") : Promise.resolve({ items: [] })), [session.revoked]);
	const mcp = caps?.capabilities.mcp;
	const spaceName = (id: string) => spaces.find((s) => s.id === id)?.name ?? t("account.space");
	return (
		<Stack gap="section">
			<Section title={t("account.mcp.title")} description={t("account.mcp.description")}>
				{mcp?.enabled && mcp.url ? (
					<CopyField label={t("account.mcp.url")} value={mcp.url} labels={copyLabels()} toast description={t("account.mcp.urlHint")} />
				) : (
					<p className="text-sm text-muted">{session.emailVerified ? t("account.mcp.disabled") : t("account.mcp.verifyFirst")}</p>
				)}
			</Section>
			<Section divided title={t("account.mcp.active")}>
				<Offline session={session} />
				{list.error && <p className="text-sm text-destructive">{list.error}</p>}
				{list.data && list.data.items.length === 0 && (
					<Empty>
						<EmptyHeader>
							<EmptyTitle>{t("account.mcp.none")}</EmptyTitle>
							<EmptyDescription>{t("account.mcp.noneBody")}</EmptyDescription>
						</EmptyHeader>
					</Empty>
				)}
				<ItemGroup>
					{list.data?.items.map((c) => (
						<Item key={c.id} variant="outline" size="sm" data-testid={`connection-${c.id}`}>
							<ItemMedia variant="icon">
								<IconPlugConnected />
							</ItemMedia>
							<ItemContent>
								<ItemTitle>{c.clientName}</ItemTitle>
								<ItemDescription>
									{[c.spaceIds.map(spaceName).join(", "), t("account.mcp.connected", { date: dateOnly(c.createdAt) }), c.lastUsedAt ? t("account.lastUsed", { date: dateTime(c.lastUsedAt) }) : null].filter(Boolean).join(" · ")}
								</ItemDescription>
							</ItemContent>
							<ItemActions>
								<Button
									size="sm"
									variant="ghost"
									onClick={async () => {
										try {
											await api(`/v1/me/connections/${c.id}`, { method: "DELETE" });
											toast(t("account.mcp.revoked", { name: c.clientName }));
											list.reload();
										} catch (e) {
											toast(errorMessage(e));
										}
									}}
								>
									{t("account.mcp.revoke")}
								</Button>
							</ItemActions>
						</Item>
					))}
				</ItemGroup>
			</Section>
		</Stack>
	);
}

/* ================================================================== administration */

const AI_ACCESS: AdminUser["aiAccess"][] = ["default", "allow", "deny"];
const mb = (b: number) => (b > 1e9 ? `${formatNumber(b / 1e9, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} GB` : `${formatNumber(b / 1e6, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`);

function Admin({ session }: { session: Session }) {
	const [q, setQ] = React.useState("");
	const [query, setQuery] = React.useState("");
	const stats = useLoad(() => api<AdminStats>("/v1/admin/stats"), []);
	const users = useLoad(() => api<{ items: AdminUser[] }>(`/v1/admin/users?q=${encodeURIComponent(query)}&limit=100`), [query]);
	const invites = useLoad(() => api<{ items: SignupInvite[] }>("/v1/admin/signup-invites"), []);
	const [created, setCreated] = React.useState<SignupInvite | null>(null);
	const [resetLink, setResetLink] = React.useState<{ name: string; url: string } | null>(null);

	const patch = async (u: AdminUser, body: Record<string, unknown>) => {
		try {
			const next = await api<AdminUser>(`/v1/admin/users/${u.id}`, { method: "PATCH", body });
			users.setData((d) => (d ? { items: d.items.map((x) => (x.id === u.id ? next : x)) } : d));
			toast(t("account.admin.saved", { name: u.name }));
		} catch (e) {
			toast(errorMessage(e));
		}
	};

	if (!isOnlineSession(session)) return <Offline session={session} />;
	return (
		<Stack gap="section">
			<Section title={t("account.server")} actions={<Button size="sm" variant="ghost" onClick={stats.reload}><IconRefresh />{t("account.admin.refresh")}</Button>}>
				{stats.data ? (
					<Facts columns={2} size="sm">
						<Fact labels={factLabels()} label={t("account.admin.users")} value={formatNumber(stats.data.users)} />
						<Fact labels={factLabels()} label={t("account.spaces")} value={formatNumber(stats.data.spaces)} />
						<Fact labels={factLabels()} label={t("account.admin.records")} value={formatNumber(stats.data.records)} />
						<Fact labels={factLabels()} label={t("account.admin.photos")} value={mb(stats.data.blobsBytes)} />
						<Fact labels={factLabels()} label={t("account.admin.importsToday")} value={formatNumber(stats.data.importsToday)} />
						<Fact labels={factLabels()} label={t("account.admin.aiCostToday")} value={formatNumber(stats.data.aiCostTodayUsd, { style: "currency", currency: "USD" })} />
					</Facts>
				) : (
					<Skeleton shape="block" />
				)}
			</Section>

			<Section divided title={t("account.admin.users")} description={t("account.admin.usersDescription")}>
				<form
					className="flex max-w-md gap-2"
					onSubmit={(e) => {
						e.preventDefault();
						setQuery(q.trim());
					}}
				>
					<Input size="sm" type="search" aria-label={t("account.admin.search")} placeholder={t("account.admin.searchPlaceholder")} value={q} onChange={(e) => setQ(e.target.value)} />
					<Button size="sm" variant="outline" type="submit">
						{t("common.search")}
					</Button>
				</form>
				{users.error && <p className="text-sm text-destructive">{users.error}</p>}
				<ItemGroup>
					{users.data?.items.map((u) => (
						<Item key={u.id} variant="outline" size="sm" data-testid={`admin-user-${u.email}`}>
							<ItemMedia>
								<PersonAvatar name={u.name} size="sm" />
							</ItemMedia>
							<ItemContent>
								<ItemTitle>
									{u.name}
									{u.isAdmin && <Badge size="sm" variant="secondary"><IconShieldCheck />{t("account.admin.badge")}</Badge>}
									{u.disabled && <Badge size="sm" variant="destructive">{t("account.admin.disabled")}</Badge>}
									<Badge size="sm" variant={u.aiEffective ? "success" : "outline"}>{u.aiEffective ? t("account.admin.aiOn") : t("account.admin.aiOff")}</Badge>
								</ItemTitle>
								<ItemDescription>
									{u.email} · {t("account.admin.aiToday", { used: u.aiDailyLimit !== null ? `${u.usageToday.ai}/${u.aiDailyLimit}` : String(u.usageToday.ai) })} ·{" "}
									{t("account.lastUsed", { date: dateTime(u.lastSeenAt) })}
								</ItemDescription>
							</ItemContent>
							<ItemActions className="flex-wrap">
								<NativeSelect size="sm" aria-label={t("account.admin.aiAccessOf", { name: u.name })} value={u.aiAccess} onChange={(e) => void patch(u, { aiAccess: e.target.value })}>
									{AI_ACCESS.map((k) => (
										<NativeSelectOption key={k} value={k}>
											{t("account.admin.aiAccess", { value: t(`account.admin.ai.${k}`) })}
										</NativeSelectOption>
									))}
								</NativeSelect>
								<LimitInput label={t("account.admin.aiLimitOf", { name: u.name })} value={u.aiDailyLimit} onSave={(v) => void patch(u, { aiDailyLimit: v })} />
								{u.id !== session.userId && (
									<>
										<label className="flex items-center gap-1 text-sm">
											<Switch size="sm" checked={u.isAdmin} onCheckedChange={(v) => void patch(u, { isAdmin: v })} aria-label={t("account.admin.adminOf", { name: u.name })} />
											{t("account.admin.badge")}
										</label>
										<label className="flex items-center gap-1 text-sm">
											<Switch size="sm" checked={!u.disabled} onCheckedChange={(v) => void patch(u, { disabled: !v })} aria-label={t("account.admin.activeOf", { name: u.name })} />
											{t("account.admin.active")}
										</label>
									</>
								)}
								<Button
									size="sm"
									variant="ghost"
									onClick={async () => {
										try {
											const r = await api<{ url: string }>(`/v1/admin/users/${u.id}/password-reset-link`, { method: "POST" });
											setResetLink({ name: u.name, url: r.url });
										} catch (e) {
											toast(errorMessage(e));
										}
									}}
								>
									<IconKey />
									{t("account.admin.resetLink")}
								</Button>
							</ItemActions>
						</Item>
					))}
				</ItemGroup>
			</Section>

			<Section
				divided
				title={t("account.admin.signupInvites")}
				description={t("account.admin.signupInvitesDescription")}
				actions={
					<Button
						size="sm"
						onClick={async () => {
							try {
								setCreated(await api<SignupInvite>("/v1/admin/signup-invites", { method: "POST", body: {} }));
								invites.reload();
							} catch (e) {
								toast(errorMessage(e));
							}
						}}
					>
						<IconPlus />
						{t("account.admin.newInvite")}
					</Button>
				}
			>
				{created?.token && <CopyField label={t("account.admin.linkOnce")} value={webInviteUrl(created.token)} labels={copyLabels()} toast />}
				<ItemGroup>
					{invites.data?.items.map((i) => (
						<Item key={i.id} variant="outline" size="sm">
							<ItemContent>
								<ItemTitle>{i.email ?? t("account.admin.anyEmail")}</ItemTitle>
								<ItemDescription>{i.usedAt ? t("account.admin.used", { date: dateTime(i.usedAt) }) : t("account.admin.expires", { date: dateTime(i.expiresAt) })}</ItemDescription>
							</ItemContent>
							<ItemActions>
								<Button
									size="sm"
									variant="ghost"
									onClick={async () => {
										try {
											await api(`/v1/admin/signup-invites/${i.id}`, { method: "DELETE" });
											invites.reload();
										} catch (e) {
											toast(errorMessage(e));
										}
									}}
								>
									{t("common.delete")}
								</Button>
							</ItemActions>
						</Item>
					))}
				</ItemGroup>
			</Section>
			<Dialog open={!!resetLink} onOpenChange={(o) => !o && setResetLink(null)}>
				<DialogContent closeLabel={t("common.close")} size="md">
					<DialogHeader>
						<DialogTitle>{t("account.admin.linkFor", { name: resetLink?.name ?? "" })}</DialogTitle>
						<DialogDescription>{t("account.admin.linkForBody")}</DialogDescription>
					</DialogHeader>
					<DialogBody>{resetLink && <CopyField label={t("account.admin.link")} value={resetLink.url} labels={copyLabels()} toast />}</DialogBody>
				</DialogContent>
			</Dialog>
		</Stack>
	);
}

function LimitInput({ label, value, onSave }: { label: string; value: number | null; onSave: (v: number | null) => void }) {
	const [text, setText] = React.useState(value === null ? "" : String(value));
	React.useEffect(() => setText(value === null ? "" : String(value)), [value]);
	return (
		<Input
			size="sm"
			className="w-24"
			type="number"
			min={0}
			aria-label={label}
			placeholder={t("account.admin.noLimit")}
			title={t("account.admin.limitTitle")}
			value={text}
			onChange={(e) => setText(e.target.value)}
			onBlur={() => {
				const v = text.trim() === "" ? null : Math.max(0, Math.round(Number(text)));
				if (v !== value && (v === null || Number.isFinite(v))) onSave(v);
			}}
		/>
	);
}


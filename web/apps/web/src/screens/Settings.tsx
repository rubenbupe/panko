import * as React from "react";
import {
	IconAdjustments,
	IconLayoutGrid,
	IconBell,
	IconArrowDown,
	IconArrowUp,
	IconCalendarWeek,
	IconInfoCircle,
	IconChefHat,
	IconCloud,
	IconDatabase,
	IconDownload,
	IconExternalLink,
	IconLink,
	IconListDetails,
	IconApps,
	IconShoppingCart,
	IconUpload,
	IconUsers,
} from "@tabler/icons-react";
import {
	AccentPicker,
	Badge,
	Button,
	Checkbox,
	Page,
	SegmentedChoice,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	SettingRow,
	Slider,
	SettingsGroup,
	Split,
	SplitAside,
	Stack,
	Switch,
	cn,
	toast,
	useMode,
	type Mode,
} from "@panko/ui/react";
import { formatQuantity, metricEquivalent } from "../core";
import { availableLangs, formatBytes, langName, languagePreference, setLanguagePreference, t, type MessageKey } from "../i18n";
import { accentOptions } from "../i18n/ds";
import { download, exportBackup } from "../data/backup";
import { pankoArchiveName } from "@panko/core/importers";
import { useRecords } from "../data/store";
import { useCollections } from "../data/library";
import { useSession } from "../data/session";
import { href } from "../router";
import { reducedMotion } from "../motion";
import { useApp } from "../shell/AppShell";
import { SyncDetails } from "../shell/AccountWidgets";
import { AppImportDialog } from "../shell/ImportDialog";
import { ScreenBar } from "../parts/ScreenBar";
import { MealSectionsEditor } from "../parts/MealSectionsEditor";
import { CardDesigner } from "../parts/CardDesigner";
import {
	dayTapOptions,
	handsFreeOptions,
	HANDS_FREE_SENSITIVITY,
	hideCheckedOptions,
	unitOptions,
	weekStartOptions,
	resetSettings,
	useSettings,
	NAV_TAB_IDS,
	type NavTabId,
} from "../state/settings";
import { APP_VERSION } from "../data/api";
import { PankoMark } from "../parts/PankoLogo";

const GROUPS: { id: string; label: MessageKey; icon: typeof IconAdjustments }[] = [
	{ id: "general", label: "settings.group.general", icon: IconAdjustments },
	{ id: "cards", label: "settings.group.cards", icon: IconLayoutGrid },
	{ id: "ingredients", label: "settings.group.ingredients", icon: IconListDetails },
	{ id: "plan", label: "settings.group.plan", icon: IconCalendarWeek },
	{ id: "cooking", label: "settings.group.cook", icon: IconChefHat },
	{ id: "notifications", label: "settings.group.notifications", icon: IconBell },
	{ id: "shopping", label: "settings.group.shopping", icon: IconShoppingCart },
	{ id: "import", label: "settings.group.import", icon: IconLink },
	{ id: "sync", label: "settings.group.sync", icon: IconCloud },
	{ id: "backup", label: "settings.group.backup", icon: IconDatabase },
	{ id: "about", label: "settings.group.about", icon: IconInfoCircle },
];

const TABS: { id: NavTabId; label: MessageKey }[] = [
	{ id: "recipes", label: "common.recipes" },
	{ id: "plan", label: "common.plan" },
	{ id: "shopping", label: "common.shopping" },
	{ id: "discover", label: "common.discover" },
];


/** Ajustes: the apps' settings (SettingsView.swift, MoreSettings), saved in this browser */
export function SettingsScreen({ section }: { section?: string }) {
	const [s, set] = useSettings();
	const { mode, setMode } = useMode();
	const { openImport } = useApp();
	const session = useSession();
	const recipes = useRecords("recipe");
	const folders = useCollections();
	const planEntries = useRecords("mealPlanEntry");
	const [exporting, setExporting] = React.useState(false);
	const [active, setActive] = React.useState(section ?? "general");
	// dropping a file on Settings imports it as «Import from another app» (IMPORTERS §10)
	const [dropped, setDropped] = React.useState<File | null>(null);
	React.useEffect(() => {
		const hasFiles = (e: DragEvent) =>
			!!e.dataTransfer && [...e.dataTransfer.types].includes("Files") && !(e.target instanceof Element && e.target.closest("input[type=file]"));
		const over = (e: DragEvent) => {
			if (!hasFiles(e)) return;
			e.preventDefault();
			e.dataTransfer!.dropEffect = "copy";
		};
		const drop = (e: DragEvent) => {
			if (!hasFiles(e)) return;
			e.preventDefault();
			const f = e.dataTransfer!.files[0];
			if (f) setDropped((cur) => cur ?? f);
		};
		document.addEventListener("dragover", over);
		document.addEventListener("drop", drop);
		return () => {
			document.removeEventListener("dragover", over);
			document.removeEventListener("drop", drop);
		};
	}, []);

	// #/settings/plan scrolls to that group (an address opened or typed)
	// (a frame later: the router puts a new route at the top right after rendering it)
	React.useEffect(() => {
		if (!section) return;
		const raf = requestAnimationFrame(() => document.getElementById(`settings-${section}`)?.scrollIntoView({ block: "start" }));
		return () => cancelAnimationFrame(raf);
	}, [section]);
	// while a click's smooth scroll runs, the index keeps the group clicked (the last ones can't reach the top)
	const pinned = React.useRef(0);
	// the index scrolls here, not through the router: a route change starts the page at the top again. The address
	// follows without a new history entry.
	const goTo = (id: string) => (e: React.MouseEvent) => {
		if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
		e.preventDefault();
		document.getElementById(`settings-${id}`)?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
		setActive(id);
		pinned.current = Date.now() + 1000;
		window.history.replaceState(null, "", href(`settings/${id}`));
	};

	// the index follows the group in view
	React.useEffect(() => {
		const els = GROUPS.map((g) => document.getElementById(`settings-${g.id}`)).filter(Boolean) as HTMLElement[];
		const io = new IntersectionObserver(
			(entries) => {
				const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
				if (top && Date.now() > pinned.current) setActive(top.target.id.replace("settings-", ""));
			},
			{ rootMargin: "-80px 0px -60% 0px" },
		);
		els.forEach((el) => io.observe(el));
		return () => io.disconnect();
	}, []);

	const toggleIn = <T extends string>(list: T[], item: T, on: boolean) => (on ? list.filter((x) => x !== item) : [...list, item]);
	const sampleQty = `${formatQuantity(1.5, "cup", s.quantityStyle)} ${t("settings.preview.cup", { count: 2 })}`;
	const sampleEq = s.units === "original" ? metricEquivalent(t("settings.preview.sample")) : null;
	const photoCount = React.useMemo(() => new Set(recipes.flatMap((r) => (r.images ?? []).map((i) => i.hash))).size, [recipes]);
	const doExport = async () => {
		setExporting(true);
		try {
			const { blob, stats } = await exportBackup(t("settings.backup.thisBrowser"));
			download(blob, pankoArchiveName());
			toast(t("settings.backup.downloaded"), {
				description: t("settings.backup.downloadedDetail", {
					recipes: t("settings.backup.recipes", { count: stats.recipes }),
					photos: t("settings.backup.photos", { count: stats.photos }),
					size: formatBytes(stats.bytes),
				}),
			});
		} finally {
			setExporting(false);
		}
	};

	return (
		<>
			<ScreenBar>{t("settings.title")}</ScreenBar>
			<Page>
				<Split from="lg" gap="section">
					<SplitAside width="third" sticky side="start" className="max-lg:hidden">
						<nav aria-label={t("settings.nav")} className="grid gap-0.5">
							{GROUPS.map((g) => (
								<a
									key={g.id}
									href={href(`settings/${g.id}`)}
									onClick={goTo(g.id)}
									aria-current={active === g.id ? "location" : undefined}
									className={cn(
										"flex items-center gap-2 rounded-xl px-item py-2 text-sm font-medium text-body transition-colors hover:bg-tint motion-reduce:transition-none",
										active === g.id && "bg-tint font-semibold",
									)}
								>
									<g.icon className={cn("size-4", active === g.id && "text-accent")} />
									{t(g.label)}
								</a>
							))}
						</nav>
					</SplitAside>

					<Stack gap="section" className="min-w-0 max-w-3xl">
						{/* narrow screens: the same index, as a row of chips */}
						<nav aria-label={t("settings.nav")} className="-mx-1 flex gap-2 overflow-x-auto px-1 py-1 lg:hidden">
							{GROUPS.map((g) => (
								<Button key={g.id} asChild size="sm" round variant={active === g.id ? "primary" : "outline"} className="shrink-0">
									<a href={href(`settings/${g.id}`)} onClick={goTo(g.id)} aria-current={active === g.id ? "location" : undefined}>
										<g.icon />
										{t(g.label)}
									</a>
								</Button>
							))}
						</nav>
						<SettingsGroup id="settings-general" title={t("settings.group.general")} icon={<IconAdjustments />}>
							<SettingRow
								label={t("settings.theme")}
								control={
									<SegmentedChoice
										size="sm"
										aria-label={t("settings.theme")}
										value={mode}
										onValueChange={(v) => setMode(v as Mode)}
										options={[
											{ value: "system", label: t("common.mode.system") },
											{ value: "light", label: t("common.mode.light") },
											{ value: "dark", label: t("common.mode.dark") },
										]}
									/>
								}
							/>
							<SettingRow
								label={t("settings.language")}
								description={t("settings.language.description")}
								htmlFor="set-language"
								control={
									<SettingSelect
										id="set-language"
										value={languagePreference() ?? "system"}
										onChange={(v) => void setLanguagePreference(v === "system" ? null : v)}
										options={[{ value: "system", label: t("settings.language.system") }, ...availableLangs().map((l) => ({ value: l, label: langName(l) }))]}
									/>
								}
							/>
							<SettingRow label={t("settings.accent")}>
								<Stack gap="group">
									<AccentPicker aria-label={t("settings.accent")} options={accentOptions()} value={s.accent} onValueChange={(v) => set({ accent: v as typeof s.accent })} />
									<AccentPreview />
								</Stack>
							</SettingRow>
							<SettingRow label={t("settings.tabs")} description={t("settings.tabs.description")}>
								{/* the navigation's order (up / down) and which tabs show; Recipes always does */}
								<ol className="grid gap-1" aria-label={t("settings.tabs")}>
									{s.tabOrder.map((id, i) => {
										const label = t(TABS.find((x) => x.id === id)!.label);
										const move = (to: number) => {
											const next = [...s.tabOrder];
											next.splice(i, 1);
											next.splice(to, 0, id);
											set({ tabOrder: next });
										};
										return (
											<li key={id} className="flex items-center gap-2 rounded-lg px-1 text-sm text-body">
												<label className="flex flex-1 items-center gap-2 py-1">
													<Checkbox
														checked={id === "recipes" || !s.hiddenTabs.includes(id)}
														disabled={id === "recipes"}
														onCheckedChange={(on) => id !== "recipes" && set({ hiddenTabs: toggleIn(s.hiddenTabs, id, !!on) })}
													/>
													{label}
													{id === "recipes" && <span className="text-xs text-muted">{t("settings.tabs.alwaysVisible")}</span>}
												</label>
												<Button variant="ghost" size="icon-sm" aria-label={t("settings.tabs.moveUp", { name: label })} disabled={i === 0} onClick={() => move(i - 1)}>
													<IconArrowUp />
												</Button>
												<Button variant="ghost" size="icon-sm" aria-label={t("settings.tabs.moveDown", { name: label })} disabled={i === s.tabOrder.length - 1} onClick={() => move(i + 1)}>
													<IconArrowDown />
												</Button>
											</li>
										);
									})}
								</ol>
								{(s.tabOrder.join() !== NAV_TAB_IDS.join() || s.hiddenTabs.length > 0) && (
									<Button variant="link" size="sm" className="self-start" onClick={() => set({ tabOrder: NAV_TAB_IDS, hiddenTabs: [] })}>
										{t("settings.tabs.reset")}
									</Button>
								)}
							</SettingRow>
							<SettingRow
								label={t("settings.units")}
								description={t("settings.units.description")}
								control={
									<SegmentedChoice size="sm" aria-label={t("settings.units")} value={s.units} onValueChange={(v) => set({ units: v as typeof s.units })} options={unitOptions()} />
								}
							/>
							<SettingRow
								label={t("settings.showUnsorted")}
								description={t("settings.showUnsorted.description")}
								htmlFor="set-unsorted"
								control={<Switch id="set-unsorted" checked={s.showUnsorted} onCheckedChange={(v) => set({ showUnsorted: v })} />}
							/>
							<SettingRow
								label={t("settings.metricEquivalent")}
								description={t("settings.metricEquivalent.description")}
								htmlFor="set-metric"
								control={<Switch id="set-metric" checked={s.metricEquivalent} onCheckedChange={(v) => set({ metricEquivalent: v })} />}
							/>
							<SettingRow
								label={t("settings.highlights")}
								description={t("settings.highlights.description")}
								htmlFor="set-highlights"
								control={<Switch id="set-highlights" checked={s.smartHighlights} onCheckedChange={(v) => set({ smartHighlights: v })} />}
							/>
						</SettingsGroup>

						<SettingsGroup id="settings-cards" title={t("settings.group.cards")} description={t("settings.cards.description")} icon={<IconLayoutGrid />}>
							<CardDesigner />
						</SettingsGroup>

						<SettingsGroup
							id="settings-ingredients"
							title={t("settings.group.ingredients")}
							icon={<IconListDetails />}
						>
							<SettingRow label={t("settings.preview")}>
								<p className="rounded-xl bg-ink-soft px-card-sm py-item text-body">
									<span className={cn("text-accent-ink", s.boldQuantity && "font-semibold")}>
										{sampleQty}
										{s.metricEquivalent && sampleEq && <span className="font-normal text-muted"> ({sampleEq})</span>}
									</span>{" "}
									{t("settings.preview.ingredient")}
									{s.showNotes && <span className="text-muted"> {t("settings.preview.note")}</span>}
								</p>
							</SettingRow>
							<SettingRow
								label={t("settings.quantities")}
								control={
									<SegmentedChoice
										size="sm"
										aria-label={t("settings.quantities")}
										value={s.quantityStyle}
										onValueChange={(v) => set({ quantityStyle: v as typeof s.quantityStyle })}
										options={[
											{ value: "fractions", label: t("settings.quantities.fractions") },
											{ value: "decimals", label: t("settings.quantities.decimals") },
										]}
									/>
								}
							/>
							<SettingRow label={t("settings.boldQuantity")} htmlFor="set-bold" control={<Switch id="set-bold" checked={s.boldQuantity} onCheckedChange={(v) => set({ boldQuantity: v })} />} />
							<SettingRow label={t("settings.showNotes")} htmlFor="set-notes" control={<Switch id="set-notes" checked={s.showNotes} onCheckedChange={(v) => set({ showNotes: v })} />} />
						</SettingsGroup>

						<SettingsGroup id="settings-plan" title={t("settings.group.plan")} icon={<IconCalendarWeek />}>
							<SettingRow
								label={t("settings.weekStart")}
								control={<SettingSelect id="set-week" value={s.weekStart} onChange={(v) => set({ weekStart: v as typeof s.weekStart })} options={weekStartOptions()} />}
								htmlFor="set-week"
							/>
							<SettingRow
								label={t("settings.dayTap")}
								htmlFor="set-daytap"
								control={<SettingSelect id="set-daytap" value={s.dayTap} onChange={(v) => set({ dayTap: v as typeof s.dayTap })} options={dayTapOptions()} />}
							/>
							<SettingRow label={t("settings.meals")} description={t("settings.meals.description")}>
								<MealSectionsEditor />
							</SettingRow>
						</SettingsGroup>

						<SettingsGroup
							id="settings-cooking"
							title={t("settings.group.cook")}
							icon={<IconChefHat />}
						>
							<SettingRow
								label={t("settings.keepScreenOn")}
								description={t("settings.keepScreenOn.description")}
								htmlFor="set-awake"
								control={<Switch id="set-awake" checked={s.keepScreenOn} onCheckedChange={(v) => set({ keepScreenOn: v })} />}
							/>
							<SettingRow
								label={t("settings.cookDark")}
								description={t("settings.cookDark.description")}
								htmlFor="set-cookdark"
								control={<Switch id="set-cookdark" checked={s.cookDark} onCheckedChange={(v) => set({ cookDark: v })} />}
							/>
							<SettingRow
								label={t("settings.textSize")}
								control={
									<SegmentedChoice
										size="sm"
										aria-label={t("settings.textSize")}
										value={s.cookTextSize}
										onValueChange={(v) => set({ cookTextSize: v as typeof s.cookTextSize })}
										options={[
											{ value: "normal", label: t("settings.textSize.normal") },
											{ value: "large", label: t("settings.textSize.large") },
											{ value: "xlarge", label: t("settings.textSize.xlarge") },
										]}
									/>
								}
							/>
							<SettingRow
								label={t("settings.handsFree")}
								description={t("settings.handsFree.description")}
								htmlFor="set-handsfree"
								control={<SettingSelect id="set-handsfree" value={s.handsFree} onChange={(v) => set({ handsFree: v as typeof s.handsFree })} options={handsFreeOptions()} />}
							/>
							{s.handsFree === "face" && (
								<SettingRow label={t("settings.handsFree.sensitivity")}>
									<div className="grid gap-1">
										<Slider
											aria-label={t("settings.handsFree.sensitivity")}
											min={HANDS_FREE_SENSITIVITY.min}
											max={HANDS_FREE_SENSITIVITY.max}
											step={0.05}
											value={[s.handsFreeSensitivity]}
											onValueChange={([v]) => v !== undefined && set({ handsFreeSensitivity: v })}
										/>
										<div className="flex justify-between text-xs text-muted">
											<span>{t("settings.handsFree.pronounced")}</span>
											<span>{t("settings.handsFree.subtle")}</span>
										</div>
									</div>
								</SettingRow>
							)}
						</SettingsGroup>

						<SettingsGroup id="settings-notifications" title={t("settings.group.notifications")} icon={<IconBell />}>
							<TimerNotificationsRow />
						</SettingsGroup>

						<SettingsGroup id="settings-shopping" title={t("settings.group.shopping")} icon={<IconShoppingCart />}>
							<SettingRow
								label={t("settings.hideChecked")}
								htmlFor="set-hide"
								control={<SettingSelect id="set-hide" value={s.hideChecked} onChange={(v) => set({ hideChecked: v as typeof s.hideChecked })} options={hideCheckedOptions()} />}
							/>
						</SettingsGroup>

						<SettingsGroup
							id="settings-import"
							title={t("settings.group.import")}
							icon={<IconLink />}
						>
							<SettingRow
								label={t("settings.clipboard")}
								description={t("settings.clipboard.description")}
								htmlFor="set-clipboard"
								control={<Switch id="set-clipboard" checked={s.clipboard} onCheckedChange={(v) => set({ clipboard: v })} />}
							/>
							<SettingRow
								label={t("settings.detectFeeds")}
								description={t("settings.detectFeeds.description")}
								htmlFor="set-feeds"
								control={<Switch id="set-feeds" checked={s.detectFeeds} onCheckedChange={(v) => set({ detectFeeds: v })} />}
							/>
						</SettingsGroup>

						<SettingsGroup
							id="settings-sync"
							title={t("settings.group.sync")}
							icon={<IconCloud />}
						>
							<SettingRow
								label={t("settings.status")}
								description={session ? t("settings.status.connected", { server: session.serverUrl, email: session.email }) : t("settings.status.local")}
								control={
									<Badge variant={session ? "success" : "outline"}>{session ? t("settings.status.withAccount") : t("settings.status.thisBrowser")}</Badge>
								}
							/>
							<SettingRow
								label={t("common.account")}
								description={session?.name}
								control={
									<Button variant="outline" size="sm" asChild>
										<a href={href(session ? "account" : "sign-in")}>
											<IconUsers />
											{session ? t("settings.account.open") : t("settings.account.signIn")}
										</a>
									</Button>
								}
							/>
							<SyncDetails />
						</SettingsGroup>

						<SettingsGroup
							id="settings-backup"
							title={t("settings.group.backup")}
							icon={<IconDatabase />}
						>
							<SettingRow
								label={t("settings.backup.exportAll")}
								description={t("settings.backup.summary", { recipes: t("settings.backup.recipes", { count: recipes.length }), photos: t("settings.backup.photos", { count: photoCount }) })}
								control={
									<Button variant="outline" size="sm" loading={exporting} onClick={() => void doExport()} data-testid="export-backup">
										<IconDownload />
										{t("settings.backup.export")}
									</Button>
								}
							/>
							<SettingRow
								label={t("settings.backup.import")}
								description={t("settings.backup.importDescription")}
								control={
									<Button variant="outline" size="sm" onClick={() => openImport("backup")}>
										<IconUpload />
										{t("settings.backup.importButton")}
									</Button>
								}
							/>
							<SettingRow
								label={t("settings.backup.otherApp")}
								description={t("settings.backup.otherAppDescription")}
								control={
									<Button variant="outline" size="sm" onClick={() => openImport("app")} data-testid="settings-import-app">
										<IconApps />
										{t("settings.backup.importButton")}
									</Button>
								}
							/>
						</SettingsGroup>

						<SettingsGroup id="settings-about" title={t("settings.group.about")} icon={<IconInfoCircle />}>
							<div className="flex flex-col items-center gap-2 px-item py-group text-center">
								<PankoMark size="lg" />
								<p className="font-display text-xl font-extrabold text-navy">Panko</p>
								<p className="max-w-md text-sm text-muted">{t("settings.about.tagline")}</p>
							</div>
							<SettingRow label={t("settings.about.version")} control={<span className="text-sm text-muted tabular-nums">{APP_VERSION}</span>} />
							<SettingRow label={t("settings.about.recipes")} control={<span className="text-sm text-muted tabular-nums">{recipes.length}</span>} />
							<SettingRow label={t("settings.about.folders")} control={<span className="text-sm text-muted tabular-nums">{folders.length}</span>} />
							<SettingRow label={t("settings.about.planEntries")} control={<span className="text-sm text-muted tabular-nums">{planEntries.length}</span>} />
						</SettingsGroup>

						<Stack direction="row" align="center" justify="end" wrap>
							<Button
								variant="destructive-outline"
								size="sm"
								onClick={() => {
									resetSettings();
									setMode("system");
									toast(t("settings.reset.done"));
								}}
							>
								{t("settings.reset")}
							</Button>
						</Stack>
					</Stack>
				</Split>
			</Page>
			<AppImportDialog file={dropped} onClose={() => setDropped(null)} />
		</>
	);
}

/** Notifications → Timers: turning it on asks the browser's permission; blocked or unsupported → off and disabled */
function TimerNotificationsRow() {
	const [s, set] = useSettings();
	const supported = typeof window !== "undefined" && "Notification" in window;
	const [permission, setPermission] = React.useState<NotificationPermission>(supported ? Notification.permission : "denied");
	const blocked = !supported || permission === "denied";
	const toggle = async (on: boolean) => {
		if (on && supported && Notification.permission === "default") {
			let next: NotificationPermission = "default";
			try {
				next = await Notification.requestPermission();
			} catch {
				/* the browser refused to ask */
			}
			setPermission(next);
			if (next !== "granted") {
				set({ timerNotifications: false });
				if (next === "denied") toast(t("settings.notifications.blocked"));
				return;
			}
		}
		set({ timerNotifications: on });
	};
	return (
		<SettingRow
			label={t("settings.notifications.timers")}
			description={!supported ? t("settings.notifications.unsupported") : permission === "denied" ? t("settings.notifications.blocked") : t("settings.notifications.timers.description")}
			htmlFor="set-timer-notifications"
			control={<Switch id="set-timer-notifications" checked={s.timerNotifications && !blocked} disabled={blocked} onCheckedChange={(v) => void toggle(v)} />}
		/>
	);
}

function SettingSelect({ id, value, onChange, options, "data-testid": testId }: { id: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; "data-testid"?: string }) {
	return (
		<Select value={value} onValueChange={onChange}>
			<SelectTrigger id={id} size="sm" className="min-w-44" data-testid={testId}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent align="end">
				{options.map((o) => (
					<SelectItem key={o.value} value={o.value}>
						{o.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

/** what the accent touches, like the apps' «Preview» */
function AccentPreview() {
	return (
		<div className="grid gap-item rounded-2xl bg-ink-soft p-card-sm" aria-label={t("settings.accentPreview")}>
			<p className="text-xs font-bold tracking-wide text-muted uppercase">{t("settings.preview")}</p>
			<div className="flex flex-wrap items-center gap-2">
				<Button size="sm" tabIndex={-1}>
					<IconChefHat />
					{t("settings.accentPreview.cook")}
				</Button>
				<Button size="sm" variant="outline" tabIndex={-1}>
					{t("settings.accentPreview.scale")}
				</Button>
				<Badge variant="primary">{t("settings.accentPreview.today")}</Badge>
				<Badge variant="secondary">{t("settings.accentPreview.tag")}</Badge>
				<Switch checked aria-label={t("settings.accentPreview.example")} tabIndex={-1} />
				<Checkbox checked aria-label={t("settings.accentPreview.example")} tabIndex={-1} />
			</div>
			<p className="text-body">
				<span className="font-semibold text-accent-ink">{t("settings.accentPreview.qty")}</span> {t("settings.accentPreview.line")} ·{" "}
				<span className="font-medium text-accent-ink underline underline-offset-4">
					{t("settings.accentPreview.recipe")}
					<IconExternalLink className="ml-1 inline size-3.5" />
				</span>
			</p>
		</div>
	);
}

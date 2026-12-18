import * as React from "react";
import {
	IconAlertTriangle,
	IconApps,
	IconArrowLeft,
	IconClipboardText,
	IconDatabaseImport,
	IconFileTypePdf,
	IconLink,
	IconPhoto,
	IconSparkles,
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
	Field,
	FileInput,
	Input,
	Item,
	ItemContent,
	ItemDescription,
	ItemGroup,
	ItemMedia,
	ItemTitle,
	Progress,
	Spinner,
	Stack,
	Textarea,
	toast,
} from "@panko/ui/react";
import { normalizeUrl, parseTextRecipe, toIngredientSections, toStepSections, type ImportJob } from "../core";
import { UnknownFileError, formatName, importFromApp, type ImportProgress, type ImportSummary } from "../data/importer";
import { importBackup } from "../data/backup";
import { useImportOptions } from "../data/session";
import { ApiError } from "../data/api";
import {
	jobError,
	UPLOAD_LIMITS,
	cancelImport,
	handleAiError,
	importUnits,
	jobDraft,
	startImport,
	uploadFile,
	watchImport,
	type ImportInput,
} from "../data/imports";
import { recognizePhotos } from "../data/ocr";
import { useSettings } from "../state/settings";
import { openEditorWith } from "../state/draft";
import { go } from "../router";
import { feedOfferFor, subscribe } from "../data/discover";
import { formatTime, getLang, t } from "../i18n";
import { tr } from "../i18n/rich";

export type ImportKind = "menu" | "text" | "app" | "backup" | "url" | "photo" | "pdf";

const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

type SetBusy = (b: boolean) => void;

/**
 * «Add recipe»: type it, paste text (local parser), bring it from another app (IMPORTERS §10) or from a backup; with an
 * account, from a website and, if the account has AI, from text, photos or PDF. Whatever the server doesn't allow isn't
 * even shown (AR §6.6).
 */
/**
 * `initial`: the link (url) or text (text) to start with: a share, an `#/import` link. `files`: files shared to the
 * app (photos, a PDF, a .panko file or another app's export), already chosen in that import.
 */
export function ImportDialog({ kind, initial, files, onClose }: { kind: ImportKind | null; initial?: string; files?: File[]; onClose: () => void }) {
	const [view, setView] = React.useState<ImportKind>("menu");
	React.useEffect(() => {
		if (kind) setView(kind);
	}, [kind]);
	const open = kind !== null;
	const [busy, setBusy] = React.useState(false);
	const back = kind === "menu" ? () => setView("menu") : undefined;
	return (
		<Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
			<DialogContent closeLabel={t("common.close")} size={view === "text" ? "lg" : "md"}>
				{view === "menu" && <Menu onPick={setView} />}
				{view === "text" && <TextImport onBack={back} onClose={onClose} setBusy={setBusy} initial={kind === "text" ? initial : undefined} />}
				{view === "url" && <UrlImport onBack={back} onClose={onClose} setBusy={setBusy} onPasteText={() => setView("text")} initial={kind === "url" ? initial : undefined} />}
				{view === "photo" && <FilesImport kind="image" onBack={back} onClose={onClose} setBusy={setBusy} initialFiles={kind === "photo" ? files : undefined} />}
				{view === "pdf" && <FilesImport kind="pdf" onBack={back} onClose={onClose} setBusy={setBusy} initialFiles={kind === "pdf" ? files : undefined} />}
				{view === "app" && <AppImport onBack={back} onClose={onClose} setBusy={setBusy} initialFile={kind === "app" ? files?.[0] : undefined} />}
				{view === "backup" && <BackupImport onBack={back} onClose={onClose} initialFile={kind === "backup" ? files?.[0] : undefined} />}
			</DialogContent>
		</Dialog>
	);
}

function Menu({ onPick }: { onPick: (k: ImportKind) => void }) {
	const options = useImportOptions();
	const option = (icon: React.ReactNode, title: string, description: string, onClick: () => void, testId: string) => (
		<Item asChild variant="outline">
			<button type="button" onClick={onClick} data-testid={testId}>
				<ItemMedia variant="icon">{icon}</ItemMedia>
				<ItemContent>
					<ItemTitle>{title}</ItemTitle>
					<ItemDescription>{description}</ItemDescription>
				</ItemContent>
			</button>
		</Item>
	);
	return (
		<>
			<DialogHeader>
				<DialogTitle>{t("importer.menu.title")}</DialogTitle>
			</DialogHeader>
			<DialogBody>
				<Stack gap="item">
					<ItemGroup>
						{options.url &&
							option(
								<IconLink />,
								t("importer.url.title"),
								options.aiUrlFallback ? t("importer.menu.urlHintAi") : t("importer.menu.urlHint"),
								() => onPick("url"),
								"import-url",
							)}
						{option(
							<IconClipboardText />,
							t("importer.text.title"),
							options.aiText ? t("importer.menu.textHintAi") : t("importer.menu.textHint"),
							() => onPick("text"),
							"import-text",
						)}
						{(options.aiImage || options.photoOcr) && option(<IconPhoto />, t("importer.photos.title"), t("importer.menu.photosHint", { count: 6 }), () => onPick("photo"), "import-photo")}
						{options.aiFile && option(<IconFileTypePdf />, t("importer.pdf.title"), t("importer.menu.pdfHint"), () => onPick("pdf"), "import-pdf")}
						{option(<IconApps />, t("importer.menu.app"), t("importer.menu.appHint"), () => onPick("app"), "import-app")}
						{option(<IconDatabaseImport />, t("importer.menu.backup"), t("importer.menu.backupHint"), () => onPick("backup"), "import-backup")}
					</ItemGroup>
					{(options.aiText || options.aiImage || options.aiFile || options.aiUrlFallback) && <QuotaNote />}
				</Stack>
			</DialogBody>
		</>
	);
}

/** AR §6.6: the remaining quota is only shown when 5 or fewer are left */
function QuotaNote() {
	const { quota } = useImportOptions();
	const ai = quota?.ai;
	if (!ai || ai.remaining === null || ai.remaining > 5) return null;
	const time = formatTime(ai.resetAt);
	return (
		<p className="text-sm text-muted" data-testid="ai-quota">
			<IconSparkles className="mr-1 inline size-4 align-text-bottom" aria-hidden />
			{ai.remaining === 0
				? t("importer.quota.none", { time })
				: t("importer.quota.left", { count: ai.remaining })}
		</p>
	);
}

function Back({ onBack }: { onBack?: () => void }) {
	if (!onBack) return null;
	return (
		<Button variant="ghost" size="sm" onClick={onBack} className="self-start">
			<IconArrowLeft />
			{t("common.back")}
		</Button>
	);
}

function ErrorAlert({ error, title = t("importer.failed") }: { error: string | null; title?: string }) {
	if (!error) return null;
	return (
		<Alert variant="destructive">
			<IconAlertTriangle />
			<AlertTitle>{title}</AlertTitle>
			<AlertDescription>{error}</AlertDescription>
		</Alert>
	);
}

/* ------------------------------------------------------------------ server-side import */

type RunState = { phase: "idle" } | { phase: "preparing" } | { phase: "running"; job: ImportJob };

/**
 * Uploads whatever is needed, creates the job and follows it until the draft, which opens in the editor for review
 * before saving. Cancelling aborts the upload or cancels the job on the server.
 */
function useServerImport(onClose: () => void, setBusy: SetBusy) {
	const [settings] = useSettings();
	const [state, setState] = React.useState<RunState>({ phase: "idle" });
	const [error, setError] = React.useState<string | null>(null);
	const [errorCode, setErrorCode] = React.useState<string | null>(null);
	const abort = React.useRef<AbortController | null>(null);
	const jobId = React.useRef<string | null>(null);

	React.useEffect(() => () => abort.current?.abort(), []);

	const fail = (code: string, message: string, details?: Record<string, unknown> | null) => {
		setErrorCode(code);
		setError(handleAiError(code, details) ?? message);
	};

	const run = async (prepare: (signal: AbortSignal) => Promise<ImportInput>, ai: boolean) => {
		const ctrl = new AbortController();
		abort.current = ctrl;
		jobId.current = null;
		setError(null);
		setErrorCode(null);
		setBusy(true);
		setState({ phase: "preparing" });
		try {
			const input = await prepare(ctrl.signal);
			const job = await startImport(input, { ai, units: importUnits(settings.units) }, ctrl.signal);
			jobId.current = job.id;
			setState({ phase: "running", job });
			const final = await watchImport(job, (j) => setState({ phase: "running", job: j }), ctrl.signal);
			if (final.status === "done") {
				const draft = jobDraft(final);
				if (!draft) return fail("internal", jobError("internal")!);
				setBusy(false);
				onClose();
				openEditorWith(draft);
				const warnings = final.result?.warnings ?? [];
				toast(final.cached ? t("importer.done.cached") : t("importer.done.review"), {
					description: warnings.length ? warnings.slice(0, 3).join(" · ") : undefined,
				});
				if (input.kind === "url" && settings.detectFeeds && !normalizeUrl(input.url)?.platform) void offerFeed(input.url);
				return;
			}
			if (final.status === "canceled") return;
			const code = final.error?.code ?? "internal";
			fail(code, jobError(code) ?? final.error?.message ?? jobError("internal")!);
		} catch (e) {
			if (ctrl.signal.aborted) return;
			if (e instanceof ApiError) fail(e.code, e.message, e.details);
			else fail("internal", e instanceof Error ? e.message : jobError("internal")!);
		} finally {
			if (abort.current === ctrl) abort.current = null;
			setBusy(false);
			setState((s) => (s.phase === "idle" ? s : { phase: "idle" }));
		}
	};

	const cancel = () => {
		abort.current?.abort();
		if (jobId.current) void cancelImport(jobId.current);
		jobId.current = null;
		setState({ phase: "idle" });
		setBusy(false);
	};

	return { state, running: state.phase !== "idle", error, errorCode, run, cancel };
}

/** «Follow this site?» after importing from a link whose site has a feed not followed yet (FeedOffer on iOS) */
async function offerFeed(url: string) {
	const offer = await feedOfferFor(url);
	if (!offer) return;
	toast(t("importer.feedOffer.title", { name: offer.title }), {
		description: t("importer.feedOffer.body", { host: offer.host }),
		duration: 20_000,
		action: {
			label: t("importer.feedOffer.follow"),
			onClick: () =>
				void subscribe(offer.feedUrl, offer.title).then(
					() => toast(t("discover.following", { name: offer.title })),
					() => toast(t("importer.feedOffer.failed")),
				),
		},
	});
}

/** Just a loader while the import runs: no step-by-step text. */
function RunProgress({ state }: { state: RunState }) {
	if (state.phase === "idle") return null;
	return (
		<div className="flex justify-center py-2" role="status" aria-live="polite" aria-label={t("importer.progress")} data-testid="import-progress">
			<Spinner className="size-6" />
		</div>
	);
}

function UrlImport({ onBack, onClose, setBusy, onPasteText, initial }: { onBack?: () => void; onClose: () => void; setBusy: SetBusy; onPasteText: () => void; initial?: string }) {
	const options = useImportOptions();
	const [url, setUrl] = React.useState(initial ?? "");
	const imp = useServerImport(onClose, setBusy);
	const valid = /^\s*(https?:\/\/)?[^\s.]+\.[^\s]+\s*$/i.test(url);
	const submit = (e: React.FormEvent) => {
		e.preventDefault();
		if (!valid || imp.running) return;
		const clean = url.trim();
		const full = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
		// YouTube: Gemini reads the video from its link on the server (nothing is downloaded). TikTok/Instagram videos
		// can only be captured by the mobile apps.
		const platform = normalizeUrl(full)?.platform ?? null;
		const video = platform === "youtube";
		void imp.run(async () => {
			if (platform === "tiktok" || platform === "instagram") throw new ApiError(400, "video_mobile_only", t("importer.url.videoMobileOnly"));
			if (video && !options.aiVideo) throw new ApiError(403, "video_needs_ai", t("importer.url.videoNeedsAi"));
			return { kind: "url", url: full };
		}, video || options.aiUrlFallback);
	};
	return (
		<form onSubmit={submit}>
			<DialogHeader>
				{!imp.running && <Back onBack={onBack} />}
				<DialogTitle>{t("importer.url.title")}</DialogTitle>
				<DialogDescription>
					{options.aiUrlFallback
						? t("importer.url.descriptionAi")
						: t("importer.url.description")}
					{options.aiVideo && ` ${t("importer.url.videoHint")}`}
				</DialogDescription>
			</DialogHeader>
			<DialogBody>
				<Stack>
					<Field label={t("importer.url.link")} htmlFor="import-url-input">
						<Input
							id="import-url-input"
							type="url"
							inputMode="url"
							autoFocus
							placeholder="https://…"
							value={url}
							disabled={imp.running}
							onChange={(e) => setUrl(e.target.value)}
						/>
					</Field>
					<RunProgress state={imp.state} />
					<ErrorAlert error={imp.error} />
					{imp.errorCode === "not_a_recipe" && !options.aiUrlFallback && (
						<Button type="button" variant="link" size="sm" className="self-start" onClick={onPasteText}>
							{t("importer.url.pasteInstead")}
						</Button>
					)}
					{(options.aiUrlFallback || options.aiVideo) && <QuotaNote />}
				</Stack>
			</DialogBody>
			<DialogFooter>
				<Button type="button" variant="outline" onClick={imp.running ? imp.cancel : onClose}>
					{t("common.cancel")}
				</Button>
				<Button type="submit" disabled={!valid} loading={imp.running} data-testid="import-url-submit">
					{t("importer.import")}
				</Button>
			</DialogFooter>
		</form>
	);
}

function FilesImport({ kind, onBack, onClose, setBusy, initialFiles }: { kind: "image" | "pdf"; onBack?: () => void; onClose: () => void; setBusy: SetBusy; initialFiles?: File[] }) {
	const [files, setFiles] = React.useState<File[]>(initialFiles ?? []);
	// shared files are already chosen: their names show until others are picked
	const [shared, setShared] = React.useState(!!initialFiles?.length);
	const imp = useServerImport(onClose, setBusy);
	const options = useImportOptions();
	const photos = kind === "image";
	// photos without AI (no account / AI off) or offline: read on the device (OCR) → the text parser, as on Android
	const local = photos && options.photoOcr && (!options.aiImage || !navigator.onLine);
	const ocr = useLocalOcr(onClose, setBusy);
	const running = imp.running || ocr.running;
	const max = photos ? 6 : 1;
	const limitMb = Math.round(UPLOAD_LIMITS[kind].maxBytes / 1024 / 1024);
	const tooMany = files.length > max;
	const start = () => {
		if (!files.length || tooMany) return;
		if (local) return void ocr.run(files);
		void imp.run(async (signal) => {
			const ids: string[] = [];
			for (const f of files) ids.push(await uploadFile(f, kind, signal));
			return photos ? { kind: "image", uploadIds: ids } : { kind: "file", uploadId: ids[0]! };
		}, true);
	};
	return (
		<>
			<DialogHeader>
				{!running && <Back onBack={onBack} />}
				<DialogTitle>{photos ? t("importer.photos.title") : t("importer.pdf.title")}</DialogTitle>
				<DialogDescription>
					{local ? (
						t("importer.photos.descriptionLocal", { max })
					) : (
						<>
							{photos ? t("importer.photos.description", { mb: limitMb, max }) : t("importer.pdf.description", { mb: limitMb })}{" "}
							{t("importer.files.aiReview")}
						</>
					)}
				</DialogDescription>
			</DialogHeader>
			<DialogBody>
				<Stack>
					<Field label={photos ? t("importer.photos.field") : t("importer.file")} htmlFor="import-files-input" error={tooMany ? t("importer.photos.tooMany", { count: max }) : undefined}>
						{shared && <SharedNames files={files} />}
						<FileInput
							id="import-files-input"
							accept={local ? LOCAL_PHOTO_TYPES.join(",") : UPLOAD_LIMITS[kind].types.join(",") + (photos ? ",.heic,.heif" : ",.pdf")}
							multiple={photos}
							disabled={running}
							labels={{ choose: photos ? t("importer.photos.choose") : t("importer.pdf.choose"), placeholder: photos ? t("importer.photos.none") : t("importer.file.none"), clear: t("common.remove") }}
							onChange={(e) => {
								setShared(false);
								setFiles([...(e.target.files ?? [])]);
							}}
						/>
					</Field>
					<RunProgress state={ocr.running ? { phase: "preparing" } : imp.state} />
					<ErrorAlert error={local ? ocr.error : imp.error} />
					{!local && <QuotaNote />}
				</Stack>
			</DialogBody>
			<DialogFooter>
				<Button variant="outline" onClick={ocr.running ? ocr.cancel : imp.running ? imp.cancel : onClose}>
					{t("common.cancel")}
				</Button>
				<Button disabled={!files.length || tooMany} loading={running} onClick={start} data-testid="import-files-submit">
					{local ? (
						t("importer.photos.read")
					) : (
						<>
							<IconSparkles />
							{t("importer.importAi")}
						</>
					)}
				</Button>
			</DialogFooter>
		</>
	);
}

/** What on-device OCR reads (no HEIC: browsers can't decode it outside Safari). */
const LOCAL_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** On-device OCR of photos (data/ocr.ts) → the local text parser → the editor; just a loader while it runs. */
function useLocalOcr(onClose: () => void, setBusy: SetBusy) {
	const [running, setRunning] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);
	const abort = React.useRef<AbortController | null>(null);
	React.useEffect(() => () => abort.current?.abort(), []);
	const run = async (files: File[]) => {
		const ctrl = new AbortController();
		abort.current = ctrl;
		setError(null);
		setRunning(true);
		setBusy(true);
		try {
			const text = await recognizePhotos(files, getLang(), ctrl.signal);
			if (ctrl.signal.aborted) return;
			const parsed = text.trim() ? parseTextRecipe(text) : null;
			if (!parsed?.title) return setError(t("importer.photos.noText"));
			setBusy(false);
			onClose();
			openEditorWith({
				title: parsed.title,
				summary: parsed.summary,
				yield: parsed.servings ? { servings: parsed.servings, text: null } : null,
				ingredients: toIngredientSections(lines(parsed.ingredientsText)),
				steps: toStepSections(lines(parsed.stepsText)),
				notes: parsed.notes,
				source: { kind: "image", url: null, name: null },
			});
			toast(t("importer.done.review"));
		} catch (e) {
			if (!ctrl.signal.aborted) {
				console.warn("[panko-ocr]", e);
				setError(t("importer.photos.ocrFailed"));
			}
		} finally {
			if (abort.current === ctrl) abort.current = null;
			setRunning(false);
			setBusy(false);
		}
	};
	const cancel = () => {
		abort.current?.abort();
		abort.current = null;
		setRunning(false);
		setBusy(false);
	};
	return { running, error, run, cancel };
}

function TextImport({ onBack, onClose, setBusy, initial }: { onBack?: () => void; onClose: () => void; setBusy: SetBusy; initial?: string }) {
	const options = useImportOptions();
	const [text, setText] = React.useState(initial ?? "");
	const parsed = React.useMemo(() => (text.trim() ? parseTextRecipe(text) : null), [text]);
	const count = (text: string) => lines(text).filter((l) => !/[:]$|^#/.test(l)).length;
	const imp = useServerImport(onClose, setBusy);
	const useLocal = () => {
		if (!parsed) return;
		onClose();
		openEditorWith({
			title: parsed.title,
			summary: parsed.summary,
			yield: parsed.servings ? { servings: parsed.servings, text: null } : null,
			ingredients: toIngredientSections(lines(parsed.ingredientsText)),
			steps: toStepSections(lines(parsed.stepsText)),
			notes: parsed.notes,
			source: { kind: "text", url: null, name: null },
		});
	};
	return (
		<>
			<DialogHeader>
				{!imp.running && <Back onBack={onBack} />}
				<DialogTitle>{t("importer.text.title")}</DialogTitle>
				<DialogDescription>
					{t("importer.text.description")}
					{options.aiText && ` ${t("importer.text.descriptionAi")}`}
				</DialogDescription>
			</DialogHeader>
			<DialogBody>
				<Stack>
					<Field label={t("importer.text.field")} htmlFor="import-text-area">
						<Textarea
							id="import-text-area"
							rows={12}
							value={text}
							disabled={imp.running}
							onChange={(e) => setText(e.target.value)}
							placeholder={t("importer.text.placeholder")}
						/>
					</Field>
					{parsed && !imp.running && (
						<p className="text-sm text-muted" aria-live="polite">
							{t("importer.text.parsed", { title: parsed.title })} · {t("importer.text.ingredients", { count: count(parsed.ingredientsText) })} ·{" "}
							{t("importer.text.steps", { count: count(parsed.stepsText) })}
							{parsed.servings ? ` · ${t("importer.text.servings", { count: parsed.servings })}` : ""}
						</p>
					)}
					<RunProgress state={imp.state} />
					<ErrorAlert error={imp.error && `${imp.error.replace(/\.?$/, ".")} ${t("importer.text.aiFailedHint")}`} title={t("importer.text.aiFailed")} />
					{options.aiText && <QuotaNote />}
				</Stack>
			</DialogBody>
			<DialogFooter>
				<Button variant="outline" onClick={imp.running ? imp.cancel : onClose}>
					{t("common.cancel")}
				</Button>
				{options.aiText && (
					<Button
						variant="outline"
						disabled={!text.trim()}
						loading={imp.running}
						onClick={() => void imp.run(async () => ({ kind: "text", text: text.trim() }), true)}
						data-testid="import-text-ai"
					>
						<IconSparkles />
						{t("importer.text.sortAi")}
					</Button>
				)}
				<Button disabled={!parsed?.title || imp.running} onClick={useLocal}>
					{t("importer.text.review")}
				</Button>
			</DialogFooter>
		</>
	);
}

const APP_FORMATS = ["paprika", "mela", "recipekeeper", "mealie", "crouton", "schemaorg"] as const;

/**
 * «Import from another app» (IMPORTERS §10): any file (no `accept`), format detected from the content, locally
 * and without an account; it's imported as soon as it's picked. `initialFile`: a file dropped on Settings.
 */
function AppImport({ onBack, onClose, setBusy, initialFile }: { onBack?: () => void; onClose: () => void; setBusy: (b: boolean) => void; initialFile?: File | null }) {
	const [progress, setProgress] = React.useState<ImportProgress | null>(null);
	const [summary, setSummary] = React.useState<ImportSummary | null>(null);
	const [error, setError] = React.useState<string | null>(null);
	const [unknown, setUnknown] = React.useState(false);
	const abort = React.useRef<AbortController | null>(null);
	const running = !!progress && !summary;

	const start = async (file: File) => {
		setError(null);
		setUnknown(false);
		setSummary(null);
		setBusy(true);
		abort.current = new AbortController();
		setProgress({ done: 0, total: 0 });
		try {
			const s = await importFromApp(file, setProgress, abort.current.signal);
			setSummary(s);
			if (s.imported.length) toast(t("importer.app.imported", { count: s.imported.length }));
		} catch (e) {
			if (e instanceof UnknownFileError) setUnknown(true);
			else setError(e instanceof Error ? e.message : t("importer.failed"));
			setProgress(null);
		} finally {
			setBusy(false);
		}
	};

	const started = React.useRef(false);
	React.useEffect(() => {
		if (initialFile && !started.current) {
			started.current = true;
			void start(initialFile);
		}
	}, [initialFile]);

	const title = summary
		? t("importer.app.finished")
		: running && progress.format
			? t("importer.app.importingFrom", { format: formatName(progress.format) })
			: t("importer.app.title");
	return (
		<>
			<DialogHeader>
				{!running && !summary && <Back onBack={onBack} />}
				<DialogTitle>{title}</DialogTitle>
				{!running && !summary && <DialogDescription>{t("importer.app.description")}</DialogDescription>}
			</DialogHeader>
			<DialogBody>
				<Stack>
					{!progress && !summary && (
						<Field label={t("importer.file")} htmlFor="import-app-file">
							<FileInput
								id="import-app-file"
								labels={{ choose: t("importer.file.choose"), placeholder: t("importer.file.none"), clear: t("importer.file.remove") }}
								onChange={(e) => {
									const f = e.target.files?.[0];
									if (f) void start(f);
								}}
							/>
						</Field>
					)}
					{unknown && (
						<Alert variant="warning" data-testid="import-app-unknown">
							<IconAlertTriangle />
							<AlertTitle>{t("importer.app.unknown")}</AlertTitle>
							<AlertDescription>
								<ul className="grid">
									{APP_FORMATS.map((f) => (
										<li key={f}>{t(`importer.app.formats.${f}`)}</li>
									))}
								</ul>
							</AlertDescription>
						</Alert>
					)}
					{running && (
						<Stack gap="item" aria-live="polite">
							<p className="text-sm text-body">
								{progress.total ? t("importer.app.progress", { current: Math.min(progress.done + 1, progress.total), total: progress.total }) : t("importer.app.reading")}
								{progress.current && <span className="block truncate text-muted">{progress.current}</span>}
							</p>
							<Progress value={progress.total ? (progress.done / progress.total) * 100 : 5} aria-label={t("importer.progress")} />
						</Stack>
					)}
					{summary && <ImportSummaryView summary={summary} />}
					{error && (
						<Alert variant="destructive">
							<IconAlertTriangle />
							<AlertTitle>{t("importer.failed")}</AlertTitle>
							<AlertDescription>{error}</AlertDescription>
						</Alert>
					)}
				</Stack>
			</DialogBody>
			<DialogFooter>
				{running ? (
					<Button variant="outline" onClick={() => abort.current?.abort()}>
						{t("importer.stop")}
					</Button>
				) : summary ? (
					<Button
						onClick={() => {
							onClose();
							go("recipes");
						}}
					>
						{t("importer.app.viewRecipes")}
					</Button>
				) : (
					<Button variant="outline" onClick={onClose}>
						{t("common.cancel")}
					</Button>
				)}
			</DialogFooter>
		</>
	);
}

/** «Import from another app» with a file already chosen (dropped on the Settings page). */
export function AppImportDialog({ file, onClose }: { file: File | null; onClose: () => void }) {
	const [busy, setBusy] = React.useState(false);
	return (
		<Dialog open={file !== null} onOpenChange={(o) => !o && !busy && onClose()}>
			<DialogContent closeLabel={t("common.close")}>
				{file && <AppImport key={`${file.name}:${file.size}:${file.lastModified}`} onClose={onClose} setBusy={setBusy} initialFile={file} />}
			</DialogContent>
		</Dialog>
	);
}

function ImportSummaryView({ summary }: { summary: ImportSummary }) {
	return (
		<Stack gap="item">
			<ul className="grid gap-1 text-body">
				<li>
					{tr("importer.summary.imported", { count: <strong className="text-navy">{summary.imported.length}</strong> })}
				</li>
				<li>
					{tr("importer.summary.skipped", { count: <strong className="text-navy">{summary.skipped.length}</strong> })}
				</li>
				<li>
					{tr("importer.summary.failed", { count: <strong className="text-navy">{summary.failed.length}</strong> })}
				</li>
			</ul>
			{summary.failed.length > 0 && (
				<Alert variant="warning">
					<IconAlertTriangle />
					<AlertTitle>{t("importer.summary.unreadable")}</AlertTitle>
					<AlertDescription>
						<ul className="grid">
							{summary.failed.slice(0, 20).map((f, i) => (
								<li key={i}>
									{f.name}: {f.error}
								</li>
							))}
						</ul>
					</AlertDescription>
				</Alert>
			)}
		</Stack>
	);
}

function BackupImport({ onBack, onClose, initialFile }: { onBack?: () => void; onClose: () => void; initialFile?: File }) {
	const [file, setFile] = React.useState<File | null>(initialFile ?? null);
	const [shared, setShared] = React.useState(!!initialFile);
	const [busy, setBusy] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);
	return (
		<>
			<DialogHeader>
				<Back onBack={onBack} />
				<DialogTitle>{t("importer.backup.title")}</DialogTitle>
				<DialogDescription>{t("importer.backup.description")}</DialogDescription>
			</DialogHeader>
			<DialogBody>
				<Stack>
					<Field label={t("importer.file")} htmlFor="import-backup-file">
						{shared && file && <SharedNames files={[file]} />}
						<FileInput
							id="import-backup-file"
							accept=".panko,.json,application/json,application/zip,application/octet-stream"
							labels={{ choose: t("importer.file.choose"), placeholder: t("importer.file.none"), clear: t("importer.file.remove") }}
							onChange={(e) => {
								setShared(false);
								setFile(e.target.files?.[0] ?? null);
							}}
						/>
					</Field>
					{error && (
						<Alert variant="destructive">
							<IconAlertTriangle />
							<AlertTitle>{t("importer.failed")}</AlertTitle>
							<AlertDescription>{error}</AlertDescription>
						</Alert>
					)}
				</Stack>
			</DialogBody>
			<DialogFooter>
				<Button variant="outline" onClick={onClose}>
					{t("common.cancel")}
				</Button>
				<Button
					disabled={!file}
					loading={busy}
					onClick={async () => {
						if (!file) return;
						setBusy(true);
						setError(null);
						try {
							const r = await importBackup(file);
							onClose();
							if (r.kind === "draft") openEditorWith(r.draft);
							else toast(backupMessage(r.added, r.restored), { description: r.skipped ? t("importer.backup.skipped", { count: r.skipped }) : undefined });
						} catch (e) {
							setError(e instanceof Error ? e.message : t("importer.failed"));
						} finally {
							setBusy(false);
						}
					}}
				>
					{t("importer.import")}
				</Button>
			</DialogFooter>
		</>
	);
}

/** the names of files shared to the app, shown above the file picker that would replace them */
function SharedNames({ files }: { files: File[] }) {
	return (
		<p className="truncate text-sm font-medium text-navy" data-testid="import-shared-files">
			{files.map((f) => f.name).join(", ")}
		</p>
	);
}

export function backupMessage(added: Record<string, number>, restored: number): string {
	const r = added.recipe ?? 0;
	const other = Object.entries(added).filter(([k]) => k !== "recipe").reduce((n, [, v]) => n + v, 0);
	const parts = [t("importer.backup.recipes", { count: r })];
	if (other) parts.push(t("importer.backup.others", { count: other }));
	if (restored) parts.push(t("importer.backup.restored", { count: restored }));
	return t("importer.backup.imported", { list: parts.join(", ") });
}

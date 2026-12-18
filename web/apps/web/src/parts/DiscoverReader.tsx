import * as React from "react";
import { IconBookmark, IconClock, IconExternalLink, IconUsers } from "@tabler/icons-react";
import { Alert, AlertDescription, Button, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Skeleton, Stack, cn } from "@panko/ui/react";
import { isSectionLine, minutesLabel, sectionTitle, type RecipeFields } from "../core";
import { errorMessage } from "../data/api";
import { importUnits, jobDraft, jobError, startImport, watchImport } from "../data/imports";
import { ingredientLines, servingsOf, stepLines, totalMinutes } from "../data/recipes";
import type { FeedItem } from "../data/discover";
import { useSettings } from "../state/settings";
import { t } from "../i18n";
import { RecipeImage } from "./common";

type Read = { phase: "loading" } | { phase: "done"; draft: Partial<RecipeFields> } | { phase: "error"; message: string };

/**
 * A feed article read in the app: the import pipeline reads the page (without saving or using AI) and the recipe
 * shows here with a «Save recipe» bar; if it can't be read, the article opens in the blog.
 */
export function DiscoverReader({
	item,
	imageUrl,
	saved,
	saving,
	canSave,
	onSave,
	onClose,
}: {
	item: FeedItem | null;
	imageUrl: string | null;
	saved: boolean;
	saving: boolean;
	canSave: boolean;
	onSave: () => void;
	onClose: () => void;
}) {
	const [settings] = useSettings();
	const [read, setRead] = React.useState<Read>({ phase: "loading" });
	React.useEffect(() => {
		if (!item?.url) return;
		const ctrl = new AbortController();
		setRead({ phase: "loading" });
		void (async () => {
			try {
				const job = await startImport({ kind: "url", url: item.url! }, { ai: false, units: importUnits(settings.units) }, ctrl.signal);
				const final = await watchImport(job, () => undefined, ctrl.signal);
				const draft = final.status === "done" ? jobDraft(final) : null;
				if (draft) setRead({ phase: "done", draft });
				else setRead({ phase: "error", message: jobError(final.error?.code ?? "not_a_recipe") ?? t("discover.reader.failed") });
			} catch (e) {
				if (!ctrl.signal.aborted) setRead({ phase: "error", message: errorMessage(e, t("discover.reader.failed")) });
			}
		})();
		return () => ctrl.abort();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [item?.id]);

	const draft = read.phase === "done" ? read.draft : null;
	const ings = draft ? ingredientLines({ ingredients: draft.ingredients ?? [] }) : [];
	const steps = draft ? stepLines({ steps: draft.steps ?? [] }) : [];
	const cover = draft?.images?.[0]?.hash ?? null;
	const minutes = draft ? totalMinutes({ prepTime: draft.prepTime ?? null, cookTime: draft.cookTime ?? null, totalTime: draft.totalTime ?? null }) : null;
	const total = minutes ? minutesLabel(minutes) : null;
	const servings = draft ? servingsOf({ yield: draft.yield ?? null }) || null : null;
	let n = 0;

	return (
		<Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
			<DialogContent size="lg" closeLabel={t("common.close")}>
				<DialogHeader>
					<DialogTitle>{draft?.title || item?.title}</DialogTitle>
					<DialogDescription>{item?.feedTitle ?? ""}</DialogDescription>
				</DialogHeader>
				<DialogBody>
					{read.phase === "loading" && (
						<Stack gap="group" role="status" aria-label={t("discover.reader.loading")}>
							<Skeleton shape="block" size="lg" />
							<Skeleton shape="title" className="w-2/3" />
							<Skeleton lines={3} />
						</Stack>
					)}
					{read.phase === "error" && (
						<Alert>
							<AlertDescription>{read.message}</AlertDescription>
						</Alert>
					)}
					{draft && (
						<Stack gap="section">
							{cover ? (
								<RecipeImage hash={cover} title={draft.title ?? ""} ratio={16 / 9} alt={draft.title ?? ""} size="medium" />
							) : imageUrl ? (
								<img src={imageUrl} alt="" referrerPolicy="no-referrer" className="aspect-video w-full rounded-2xl object-cover" />
							) : null}
							{draft.summary && <p className="text-body text-pretty">{draft.summary}</p>}
							{(total || servings) && (
								<p className="flex flex-wrap gap-group text-sm text-muted">
									{servings ? (
										<span className="flex items-center gap-1">
											<IconUsers className="size-4" />
											{t("recipe.servingsCount", { count: servings })}
										</span>
									) : null}
									{total && (
										<span className="flex items-center gap-1">
											<IconClock className="size-4" />
											{total}
										</span>
									)}
								</p>
							)}
							{ings.length > 0 && (
								<section className="grid gap-item">
									<h3 className="font-display text-lg font-bold text-navy">{t("recipe.ingredients")}</h3>
									<ul className="grid">
										{ings.map((l, i) =>
											isSectionLine(l) ? (
												<li key={i} className="pt-group pb-1 text-xs font-bold tracking-wide text-muted uppercase">
													{sectionTitle(l)}
												</li>
											) : (
												<li key={i} className="border-b border-line-soft py-1.5 text-body last:border-0">
													{l}
												</li>
											),
										)}
									</ul>
								</section>
							)}
							{steps.length > 0 && (
								<section className="grid gap-item">
									<h3 className="font-display text-lg font-bold text-navy">{t("recipe.method")}</h3>
									<ol className="grid gap-group">
										{steps.map((s, i) => {
											if (isSectionLine(s))
												return (
													<li key={i} className="text-xs font-bold tracking-wide text-muted uppercase">
														{sectionTitle(s)}
													</li>
												);
											n++;
											return (
												<li key={i} className="grid grid-cols-[auto_1fr] gap-x-group">
													<span aria-hidden="true" className="grid size-7 place-items-center rounded-full bg-tint font-display text-sm font-bold text-navy">
														{n}
													</span>
													<p className="self-center leading-relaxed text-body">{s}</p>
												</li>
											);
										})}
									</ol>
								</section>
							)}
						</Stack>
					)}
				</DialogBody>
				{/* the «Save recipe» bar */}
				<DialogFooter>
					{item?.url && (
						<Button variant="outline" asChild>
							<a href={item.url} target="_blank" rel="noopener noreferrer">
								<IconExternalLink />
								{t("discover.openInBlog")}
							</a>
						</Button>
					)}
					{canSave && (
						<Button onClick={onSave} loading={saving} disabled={saved || read.phase === "loading"} className={cn(saved && "pointer-events-none")}>
							<IconBookmark />
							{saved ? t("discover.saved") : t("discover.reader.save")}
						</Button>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

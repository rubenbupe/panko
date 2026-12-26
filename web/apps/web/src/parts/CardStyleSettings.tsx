import * as React from "react";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	SegmentedChoice,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Button,
	SettingRow,
	Stack,
	toast,
} from "@panko/ui/react";
import { formatNumber, t } from "../i18n";
import { errorMessage } from "../data/api";
import { useCapabilities } from "../data/session";
import { splitBatch } from "@panko/core/domain";
import { aiCutoutState, cutoutPrefsChanged, planBatch, setCardPrefs, submitBatch, useCardPrefs, type BatchItem, type CutoutMethod } from "../data/cutouts";
import { useStoreVersion } from "../data/store";

/** a change to Card photos or the cutout method: saved (to the account when signed in) and the cutout work restarted */
async function saveCardPrefs(patch: Parameters<typeof setCardPrefs>[0]) {
	try {
		await setCardPrefs(patch);
		cutoutPrefsChanged();
	} catch (e) {
		toast.error(errorMessage(e));
	}
}

/** Settings → Recipe cards, first row (docs/ARCHITECTURE.md §4.6, §4.7): the library shows photos or the cut-out dish */
export function CardPhotosRow() {
	const prefs = useCardPrefs();
	return (
		<SettingRow
			label={t("settings.cardPhotos")}
			control={
				<SegmentedChoice
					size="sm"
					aria-label={t("settings.cardPhotos")}
					value={prefs.cardPhotos}
					onValueChange={(v) => void saveCardPrefs({ cardPhotos: v as "full" | "cutout" })}
					options={[
						{ value: "full", label: t("settings.cardPhotos.full") },
						{ value: "cutout", label: t("settings.cardPhotos.cutout") },
					]}
				/>
			}
		/>
	);
}

/**
 * Settings → Recipe cards, with Cut-out dish: how the dish is cut out. The AI methods are disabled, with the reason,
 * without an account or when the server doesn't offer them. Switching to one asks first when covers would go to the AI
 * as a batch (CutoutBatchDialog). The method is saved whatever happens to the batch.
 */
export function CutoutMethodRow() {
	const prefs = useCardPrefs();
	useCapabilities();
	useStoreVersion();
	const ai = aiCutoutState();
	const [ask, setAsk] = React.useState<{ method: CutoutMethod; items: BatchItem[]; change: boolean } | null>(null);
	const aiReason =
		ai.reason === "signed_out"
			? t("settings.cutoutMethod.aiOff.signedOut")
			: ai.reason === "ai_disabled"
				? t("settings.cutoutMethod.aiOff.disabled")
				: ai.reason
					? t("settings.cutoutMethod.aiOff.notConfigured")
					: null;

	const chooseMethod = (method: CutoutMethod) => {
		if (method === prefs.cutoutMethod) return;
		const items = method === "device" ? [] : planBatch(method);
		if (items.length === 0) return void saveCardPrefs({ cutoutMethod: method });
		setAsk({ method, items, change: true });
	};
	// covers an AI method still leaves with their photo (the month's images ran out, a batch was cancelled): offered
	// again here, never sent on their own
	const left = prefs.cutoutMethod !== "device" && ai.allowed ? planBatch(prefs.cutoutMethod) : [];

	const options: { value: CutoutMethod; label: string; disabled: boolean }[] = [
		{
			value: "device",
			label: t("settings.cutoutMethod.device"),
			disabled: false,
		},
		{
			value: "device+ai",
			label: t("settings.cutoutMethod.deviceAi"),
			disabled: !ai.allowed,
		},
		{
			value: "ai",
			label: t("settings.cutoutMethod.ai"),
			disabled: !ai.allowed,
		},
	];
	return (
		<>
			<SettingRow
				label={t("settings.cutoutMethod")}
				description={
					<Stack gap="item">
						<span>{t("settings.cutoutMethod.description")}</span>
						<span>{t("settings.cutoutMethod.noDevice")}</span>
						{aiReason && <span data-testid="cutout-ai-reason">{aiReason}</span>}
					</Stack>
				}
				htmlFor="set-cutout-method"
				control={
					<Select value={prefs.cutoutMethod} onValueChange={(v) => chooseMethod(v as CutoutMethod)}>
						<SelectTrigger id="set-cutout-method" size="sm" className="min-w-44" data-testid="cutout-method">
							<SelectValue />
						</SelectTrigger>
						<SelectContent align="end">
							{options.map((o) => (
								<SelectItem key={o.value} value={o.value} disabled={o.disabled && o.value !== prefs.cutoutMethod}>
									{o.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				}
			/>
			{left.length > 0 && !ask && (
				<SettingRow
					label={t("settings.cutoutLeft", { count: left.length })}
					description={t("settings.cutoutLeft.description")}
					control={
						<Button variant="outline" size="sm" data-testid="cutout-left-offer" onClick={() => setAsk({ method: prefs.cutoutMethod, items: left, change: false })}>
							{t("settings.cutoutLeft.action")}
						</Button>
					}
				/>
			)}
			{ask && <CutoutBatchDialog items={ask.items} onSave={ask.change ? () => setCardPrefs({ cutoutMethod: ask.method }) : null} onClose={() => setAsk(null)} />}
		</>
	);
}

/**
 * The batch confirmation (docs/ARCHITECTURE.md §4.6): how many covers, the approximate cost and the month's AI images
 * left. More covers than images left: only the first `remaining` go (splitBatch: most recently viewed first), the rest
 * keep their photo and are offered again later; none left: nothing can be sent, the method is still saved. `onSave`
 * (a method change) runs before the batch, so a batch the server refuses never loses the method.
 */
export function CutoutBatchDialog({ items, onSave, onClose }: { items: BatchItem[]; onSave: (() => Promise<void>) | null; onClose: () => void }) {
	const ai = aiCutoutState();
	const [busy, setBusy] = React.useState(false);
	const quota = ai.caps?.quota;
	const price = ai.caps?.batchPriceUsd;
	const remaining = quota && quota.limit !== null ? quota.remaining : null;
	const { send } = splitBatch(items, remaining);
	const count = items.length;
	const run = async (sendNow: boolean) => {
		setBusy(true);
		try {
			if (onSave) {
				await onSave();
				cutoutPrefsChanged();
			}
			if (sendNow && send.length > 0) {
				const r = await submitBatch(send);
				toast.success(t("settings.cutoutBatch.sent", { count: r.accepted }));
			}
			onClose();
		} catch (e) {
			toast.error(errorMessage(e));
			// the method is kept even when the batch was refused: close only once it's saved
			if (onSave) onClose();
		} finally {
			setBusy(false);
		}
	};
	const cost = (n: number) => formatNumber(n * (price ?? 0), { style: "currency", currency: "USD", maximumFractionDigits: 2 });
	return (
		<AlertDialog open onOpenChange={(open) => !busy && !open && onClose()}>
			<AlertDialogContent size="sm">
				<AlertDialogHeader>
					<AlertDialogTitle>{t("settings.cutoutBatch.title", { count })}</AlertDialogTitle>
					<AlertDialogDescription asChild>
						<div className="grid gap-item" data-testid="cutout-batch">
							<p>{t("settings.cutoutBatch.body")}</p>
							{remaining !== null && quota?.limit != null && (
								<p className={send.length < count ? "font-semibold text-ink" : undefined}>
									{remaining === 0
										? t("settings.cutoutBatch.none", { limit: quota.limit })
										: send.length < count
											? t("settings.cutoutBatch.some", { remaining, limit: quota.limit, send: send.length, count })
											: t("settings.cutoutBatch.quota", { remaining, limit: quota.limit })}
								</p>
							)}
							{price != null && send.length > 0 && <p className="font-semibold text-ink">{t("settings.cutoutBatch.cost", { cost: cost(send.length) })}</p>}
						</div>
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel disabled={busy}>{t("common.cancel")}</AlertDialogCancel>
					{send.length > 0 ? (
						<AlertDialogAction
							disabled={busy}
							data-testid="cutout-batch-confirm"
							onClick={(e) => {
								e.preventDefault();
								void run(true);
							}}
						>
							{send.length < count ? t("settings.cutoutBatch.confirmSome", { count: send.length }) : t("settings.cutoutBatch.confirm")}
						</AlertDialogAction>
					) : (
						onSave && (
							<AlertDialogAction
								disabled={busy}
								data-testid="cutout-batch-save"
								onClick={(e) => {
									e.preventDefault();
									void run(false);
								}}
							>
								{t("settings.cutoutBatch.saveOnly")}
							</AlertDialogAction>
						)
					)}
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

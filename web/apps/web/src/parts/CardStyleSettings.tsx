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
	SettingRow,
	Stack,
	toast,
} from "@panko/ui/react";
import { formatNumber, t } from "../i18n";
import { errorMessage } from "../data/api";
import { useCapabilities } from "../data/session";
import { aiCutoutState, cutoutPrefsChanged, planBatch, setCardPrefs, submitBatch, useCardPrefs, type BatchItem, type CutoutMethod } from "../data/cutouts";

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
 * as a batch: how many, the approximate cost and the month's images left.
 */
export function CutoutMethodRow() {
	const prefs = useCardPrefs();
	useCapabilities();
	const ai = aiCutoutState();
	const [ask, setAsk] = React.useState<{
		method: CutoutMethod;
		items: BatchItem[];
	} | null>(null);
	const [busy, setBusy] = React.useState(false);
	const aiReason =
		ai.reason === "signed_out"
			? t("settings.cutoutMethod.aiOff.signedOut")
			: ai.reason === "ai_disabled"
				? t("settings.cutoutMethod.aiOff.disabled")
				: ai.reason
					? t("settings.cutoutMethod.aiOff.notConfigured")
					: null;

	const save = saveCardPrefs;
	const chooseMethod = (method: CutoutMethod) => {
		if (method === prefs.cutoutMethod) return;
		const items = method === "device" ? [] : planBatch(method);
		if (items.length === 0) return void save({ cutoutMethod: method });
		setAsk({ method, items });
	};
	const confirm = async () => {
		if (!ask) return;
		setBusy(true);
		try {
			const r = await submitBatch(ask.items);
			await save({ cutoutMethod: ask.method });
			toast.success(t("settings.cutoutBatch.sent", { count: r.accepted }));
			setAsk(null);
		} catch (e) {
			toast.error(errorMessage(e));
		} finally {
			setBusy(false);
		}
	};

	const quota = ai.caps?.quota;
	const price = ai.caps?.batchPriceUsd;
	const count = ask?.items.length ?? 0;
	const over = !!quota && quota.remaining !== null && count > quota.remaining;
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
			<AlertDialog open={!!ask} onOpenChange={(open) => !busy && !open && setAsk(null)}>
				<AlertDialogContent size="sm">
					<AlertDialogHeader>
						<AlertDialogTitle>{t("settings.cutoutBatch.title", { count })}</AlertDialogTitle>
						<AlertDialogDescription asChild>
							<div className="grid gap-item">
								<p>{t("settings.cutoutBatch.body")}</p>
								{price != null && (
									<p className="font-semibold text-ink">
										{t("settings.cutoutBatch.cost", {
											cost: formatNumber(count * price, {
												style: "currency",
												currency: "USD",
												maximumFractionDigits: 2,
											}),
										})}
									</p>
								)}
								{quota && quota.limit !== null && quota.remaining !== null && (
									<p className={over ? "font-semibold text-brand" : undefined}>
										{over
											? t("settings.cutoutBatch.over", {
													remaining: quota.remaining,
													limit: quota.limit,
												})
											: t("settings.cutoutBatch.quota", {
													remaining: quota.remaining,
													limit: quota.limit,
												})}
									</p>
								)}
							</div>
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={busy}>{t("common.cancel")}</AlertDialogCancel>
						<AlertDialogAction
							disabled={busy || over}
							data-testid="cutout-batch-confirm"
							onClick={(e) => {
								e.preventDefault();
								void confirm();
							}}
						>
							{t("settings.cutoutBatch.confirm")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}

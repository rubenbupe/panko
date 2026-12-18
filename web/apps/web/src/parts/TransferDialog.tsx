import * as React from "react";
import { IconHome, IconUsers } from "@tabler/icons-react";
import { Button, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, RadioGroup, RadioGroupItem, toast } from "@panko/ui/react";
import type { Recipe } from "../data/recipes";
import type { Space } from "../data/api";
import { errorMessage } from "../data/api";
import { isOnlineSession, useSession, useSpaces } from "../data/session";
import { transferRecipes, transferTargets, undoTransfer, type TransferMode } from "../data/transfer";
import { compareText, t } from "../i18n";

export type TransferRequest = { mode: TransferMode; recipes: Recipe[] };

/** the space's name as the space menus show it; the personal one says so */
const spaceLabel = (s: Space) => (s.kind === "personal" ? t("account.adopt.personal", { name: s.name }) : s.name);

/** the spaces `recipes` can be moved or copied to (none: the actions are hidden) */
export function useTransferTargets(recipes: Pick<Recipe, "spaceId">[]): Space[] {
	const spaces = useSpaces();
	const online = isOnlineSession(useSession());
	const from = recipes[0]?.spaceId ?? null;
	return React.useMemo(
		() =>
			(online ? transferTargets(from, spaces) : []).sort((a, b) => Number(b.kind === "personal") - Number(a.kind === "personal") || compareText(a.name, b.name)),
		[online, from, spaces],
	);
}

/**
 * «Move to…» / «Copy to…»: pick one of the account's other spaces where the user can write, then the recipes go
 * there (docs/ARCHITECTURE.md §5.10). `onDone` runs after a successful transfer (e.g. leave the moved recipe's page).
 */
export function TransferDialog({ request, onClose, onDone }: { request: TransferRequest | null; onClose: () => void; onDone?: (r: TransferRequest) => void }) {
	const recipes = request?.recipes ?? [];
	const targets = useTransferTargets(recipes);
	const [dest, setDest] = React.useState("");
	const [busy, setBusy] = React.useState(false);
	const open = !!request;
	React.useEffect(() => {
		if (open) setDest(targets[0]?.id ?? "");
		// only on open: the first target is the suggestion
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);

	const move = request?.mode === "move";
	const count = recipes.length;
	const run = async () => {
		const target = targets.find((s) => s.id === dest);
		if (!request || !target) return;
		setBusy(true);
		try {
			const copies = await transferRecipes(request.recipes, target.id, request.mode);
			const originals = request.recipes.map((r) => r.id);
			toast(t(move ? "recipe.transfer.moved" : "recipe.transfer.copied", { count, space: target.name }), {
				description: count === 1 ? request.recipes[0]!.title : undefined,
				action: { label: t("common.undo"), onClick: () => void undoTransfer(originals, copies, request.mode) },
			});
			onClose();
			onDone?.(request);
		} catch (e) {
			toast(errorMessage(e));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
			<DialogContent closeLabel={t("common.close")}>
				<DialogHeader>
					<DialogTitle>{t(move ? "recipe.transfer.moveTitle" : "recipe.transfer.copyTitle")}</DialogTitle>
					<DialogDescription>{t(move ? "recipe.transfer.moveHint" : "recipe.transfer.copyHint", { count })}</DialogDescription>
				</DialogHeader>
				<DialogBody>
					<Field label={t("recipe.transfer.space")}>
						<RadioGroup value={dest} onValueChange={setDest}>
							{targets.map((s) => (
								<label key={s.id} className="flex cursor-pointer items-center gap-item">
									<RadioGroupItem value={s.id} />
									{s.kind === "personal" ? <IconHome className="size-4 text-muted" /> : <IconUsers className="size-4 text-muted" />}
									<span className="truncate">{spaceLabel(s)}</span>
								</label>
							))}
						</RadioGroup>
					</Field>
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={onClose} disabled={busy}>
						{t("common.cancel")}
					</Button>
					<Button loading={busy} disabled={!dest} onClick={() => void run()} data-testid="transfer-confirm">
						{t(move ? "recipe.transfer.move" : "recipe.transfer.copy")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

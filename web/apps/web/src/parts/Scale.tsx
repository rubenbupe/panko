import * as React from "react";
import { IconMinus, IconPlus } from "@tabler/icons-react";
import { Button, InputGroup, InputGroupAddon, InputGroupInput, Popover, PopoverContent, PopoverTrigger, cn } from "@panko/ui/react";
import { displayUnit, formatQuantity, parseIngredient, scaleFactor } from "../core";
import { formatNumber, t } from "../i18n";

/* Scaling, shared by the recipe page and cook mode (ScaleControls and the ingredient menu's «Adjust» on iOS). */

/** an ingredient line; one with a quantity opens «how much do you have?» and scales the recipe to it */
export function AdjustableLine({ line, factor, setFactor, highlighted = false, children }: { line: string; factor: number; setFactor: (f: number) => void; highlighted?: boolean; children: React.ReactNode }) {
	const p = React.useMemo(() => parseIngredient(line), [line]);
	const [open, setOpen] = React.useState(false);
	const [text, setText] = React.useState("");
	const text0 = children;
	const cls = cn("block w-full py-item text-left leading-snug text-body", highlighted && "font-semibold text-navy");
	if (!p.quantity || p.quantity <= 0) return <span className={cls}>{text0}</span>;
	const apply = (e: React.FormEvent) => {
		e.preventDefault();
		const n = parseAmount(text);
		if (!n || !p.quantity) return;
		setFactor(scaleFactor(p.quantity, n));
		setOpen(false);
	};
	return (
		<Popover
			open={open}
			onOpenChange={(o) => {
				setOpen(o);
				if (o) setText(formatQuantity(p.quantity! * factor, null, "decimals"));
			}}
		>
			<PopoverTrigger asChild>
				<button type="button" data-print="keep" className={cn(cls, "rounded-md hover:bg-tint")} aria-label={t("cook.adjustTo", { name: p.name || line })}>
					{text0}
				</button>
			</PopoverTrigger>
			<PopoverContent align="start" className="w-72">
				<form onSubmit={apply} className="grid gap-item">
					<p className="font-display font-bold text-navy">{t("cook.adjustTo", { name: p.name || line })}</p>
					<p className="text-sm text-muted">{t("cook.adjustHint")}</p>
					<InputGroup size="sm">
						<InputGroupInput autoFocus inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} aria-label={t("recipe.scale.amount")} />
						<InputGroupAddon align="inline-end">{displayUnit(p.unit, 2) ?? t("recipe.scale.unitFallback")}</InputGroupAddon>
					</InputGroup>
					<Button type="submit" size="sm" disabled={!parseAmount(text)}>
						{t("cook.apply")}
					</Button>
				</form>
			</PopoverContent>
		</Popover>
	);
}

/** «1,5», «1½», «3/4», «2» → number (or null) */
export function parseAmount(text: string): number | null {
	const v = text.trim().replace(",", ".");
	const glyphs: Record<string, number> = { "¼": 0.25, "½": 0.5, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125 };
	const g = /^(\d*)\s*([¼½¾⅓⅔⅛])$/.exec(v);
	if (g) return Number(g[1] || 0) + glyphs[g[2]!]!;
	const f = /^(\d+)\s*\/\s*(\d+)$/.exec(v);
	if (f) return Number(f[2]) ? Number(f[1]) / Number(f[2]) : null;
	const n = Number(v);
	return v && Number.isFinite(n) && n > 0 ? n : null;
}

/* ------------------------------------------------------------------ scaling (ScaleControls on iOS) */

const MULTIPLIERS = [0.5, 1, 2, 3];

/** the servings counter (− n +), ×½ ×1 ×2 ×3 tiles and, when scaled to an ingredient, «× 1.3 adjusted… · Reset» */
export function ScaleControls({ base, factor, setFactor }: { base: number; factor: number; setFactor: (f: number) => void }) {
	const byServings = base > 0;
	const servings = byServings ? Math.max(1, Math.round(base * factor)) : 0;
	const isTile = MULTIPLIERS.some((m) => Math.abs(m - factor) < 0.001);
	const custom = !isTile && (byServings ? Math.abs(base * factor - servings) > 0.001 : Math.round(factor / 0.25) * 0.25 !== factor);
	const change = (delta: number) => {
		if (byServings) setFactor(scaleFactor(base, Math.min(99, Math.max(1, servings + delta))));
		else setFactor(Math.min(10, Math.max(0.25, (Math.round(factor / 0.25) + delta) * 0.25)));
	};
	const fmt = (n: number) => formatQuantity(n, null, "fractions");
	return (
		<div className="grid gap-group rounded-2xl bg-tint p-card-sm">
			<div className="flex items-center justify-between gap-2">
				<Button variant="outline" size="icon-lg" round aria-label={t("cook.fewer")} disabled={byServings ? servings <= 1 : factor <= 0.25} onClick={() => change(-1)}>
					<IconMinus />
				</Button>
				<div className="grid text-center" aria-live="polite">
					<span className="font-display text-4xl font-bold text-navy tabular-nums">{byServings ? servings : `×${fmt(factor)}`}</span>
					<span className="text-sm font-medium text-muted">{byServings ? t("cook.servingsWord", { count: servings }) : t("cook.amountWord")}</span>
				</div>
				<Button variant="outline" size="icon-lg" round aria-label={t("cook.more")} disabled={byServings ? servings >= 99 : factor >= 10} onClick={() => change(1)}>
					<IconPlus />
				</Button>
			</div>
			<div className="grid grid-cols-4 gap-2" role="group" aria-label={t("recipe.scale.factor")}>
				{MULTIPLIERS.map((m) => {
					const on = Math.abs(m - factor) < 0.001;
					return (
						<Button key={m} variant={on ? "primary" : "outline"} aria-pressed={on} aria-label={t("cook.times", { n: fmt(m) })} onClick={() => setFactor(m)} className="font-display font-bold tabular-nums">
							×{fmt(m)}
						</Button>
					);
				})}
			</div>
			{custom && (
				<p className="flex items-center gap-1.5 text-sm text-muted">
					<span className="tabular-nums">× {formatNumber(factor, { maximumFractionDigits: 2 })}</span>
					<span className="flex-1">{t("cook.adjusted")}</span>
					<Button variant="ghost" size="sm" onClick={() => setFactor(1)}>
						{t("cook.reset")}
					</Button>
				</p>
			)}
		</div>
	);
}

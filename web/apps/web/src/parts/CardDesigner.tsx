import * as React from "react";
import { IconAdjustmentsHorizontal, IconChevronDown, IconMoon, IconRestore, IconSun } from "@tabler/icons-react";
import { Button, SegmentedChoice, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, SettingRow, Slider, Switch, cn, toast, useMode } from "@panko/ui/react";
import { t, type MessageKey } from "../i18n";
import { CardPhotosRow, CutoutMethodRow } from "./CardStyleSettings";
import { setCardSettingsDeviceOnly, useCardPrefs } from "../data/cutouts";
import {
	DEFAULT_DESIGN,
	PHOTO_DESIGN,
	PRESET_IDS,
	PRESETS,
	editDesign,
	resetCardDesign,
	setCardDesign,
	useCardDesign,
	useCardDesignDeviceOnly,
	type CardDesign,
	type PresetId,
} from "../state/cardDesign";
import { useSession } from "../data/session";
import { FIXED_COLORS, OUTLINE_COLORS } from "../state/cardPalette";
import { RecipeCardView, designGridStyle, type CardRecipe } from "./DesignCard";

/**
 * Settings → Recipe cards (docs/ARCHITECTURE.md §4.7): the one place for how library cards look. First Card photos (photo
 * or cut-out dish; the account's, §4.6), then a live preview with sample dishes bundled with the app (public/card-samples;
 * never the user's recipes) and a light/dark switch for it. Only with Cut-out dish: the cutout method, the design
 * presets, the main controls, more options and restore. The design is saved on this device.
 */

/**
 * The preview's dishes, bundled in public/card-samples (560 px): never the user's recipes. Whole dishes only (nothing cut
 * by the photo's frame), in every shape (wide trays, a pan with a handle, round bowls) and with long titles. Cutouts of
 * CC0 / public-domain photos (via Openverse); all three were redrawn whole by the AI cutout path. Tints are the cutouts' own (cutoutTint). Credits:
 * - roast-chicken: "Roasted spatchcock lemon chicken", Jakub Kapusnak (CC0, rawpixel 448334)
 * - shakshuka: "Middle eastern Shakshuka cast iron" (CC0, rawpixel 3282863)
 * - ramen: "Miso Ramen Dinner", cogdogblog (CC0, Flickr 2905104260)
 */
const SAMPLES = [
	{ id: "roast-chicken", tint: "#7b592a", servings: 4, minutes: 75 },
	{
		id: "shakshuka",
		tint: "#6d4324",
		servings: 2,
		minutes: 30,
		cookedDaysAgo: 3,
	},
	{ id: "ramen", tint: "#a8926b", servings: 2, minutes: 40 },
] as const;

function sampleCards(): { id: string; card: CardRecipe }[] {
	return SAMPLES.map((s) => ({
		id: s.id,
		card: {
			title: t(`settings.cards.sample.${s.id}` as MessageKey),
			cover: `/card-samples/${s.id}.webp`,
			cut: {
				state: "ready",
				entry: {
					source: s.id,
					method: "device",
					status: "ready",
					hash: `/card-samples/${s.id}-cutout.webp`,
					raw: null,
					tint: s.tint,
					at: 0,
				},
			},
			busy: false,
			servings: s.servings,
			minutes: s.minutes,
			cookedAt: "cookedDaysAgo" in s ? Date.now() - s.cookedDaysAgo * 86_400_000 : undefined,
		},
	}));
}

export function CardDesigner() {
	const stored = useCardDesign();
	const d = stored.design;
	const { resolvedMode } = useMode();
	const [previewDark, setPreviewDark] = React.useState(resolvedMode === "dark");
	const [more, setMore] = React.useState(false);
	const cutouts = useCardPrefs().cardPhotos === "cutout";
	const signedIn = !!useSession();
	const deviceOnly = useCardDesignDeviceOnly();
	const sample = React.useMemo(sampleCards, []);
	// with Card photos on Photo, the preview shows the library's photo cards
	const shown = cutouts ? d : PHOTO_DESIGN;
	const set = (patch: Partial<CardDesign>) => setCardDesign(editDesign(d, patch));
	const choose = (id: PresetId) => setCardDesign({ preset: id, design: PRESETS[id] });
	const designed = d.kind === "designed";

	return (
		<div data-testid="card-designer">
			<CardPhotosRow />

			{/* the preview stays in view while the controls below scroll */}
			<div className="design-preview-dock">
				<section className="design-preview" data-dark={previewDark ? "" : undefined} aria-label={t("settings.cards.preview")} data-testid="card-design-preview">
					<span className="design-preview-mode">
						<SegmentedChoice
							size="sm"
							aria-label={t("settings.cards.previewMode")}
							value={previewDark ? "dark" : "light"}
							onValueChange={(v) => setPreviewDark(v === "dark")}
							options={[
								{
									value: "light",
									label: t("common.mode.light"),
									icon: <IconSun />,
								},
								{
									value: "dark",
									label: t("common.mode.dark"),
									icon: <IconMoon />,
								},
							]}
						/>
					</span>
					{/* library-sized cards: two on a phone (as in its grid), three from sm up */}
					<div className={cn("grid grid-cols-2 gap-group sm:grid-cols-3", gridClass(shown))} style={shown.kind === "designed" ? designGridStyle(shown) : undefined}>
						{sample.map((s, i) => (
							<span key={s.id} className={cn("recipe-tile block", i === 2 && "max-sm:hidden")}>
								<RecipeCardView recipe={s.card} design={shown} dark={previewDark} />
							</span>
						))}
					</div>
				</section>
			</div>

			{cutouts && <CutoutMethodRow />}
			{cutouts && (
				<>
					<SettingRow
						label={t("settings.cards.design")}
						control={
							stored.preset !== DEFAULT_DESIGN.preset && (
								<Button
									variant="ghost"
									size="sm"
									onClick={() => {
										resetCardDesign();
										toast.success(t("settings.cards.restored"));
									}}
								>
									<IconRestore />
									{t("settings.cards.restore")}
								</Button>
							)
						}
					>
						<div className="grid grid-cols-3 gap-group sm:grid-cols-5" role="radiogroup" aria-label={t("settings.cards.design")} data-testid="card-design-presets">
							{PRESET_IDS.map((id) => (
								<PresetTile key={id} id={id} design={PRESETS[id]} sample={sample[sample.length - 1]!.card} dark={previewDark} checked={stored.preset === id} onSelect={() => choose(id)} />
							))}
							{stored.preset === "custom" && <PresetTile id="custom" design={d} sample={sample[sample.length - 1]!.card} dark={previewDark} checked onSelect={() => undefined} />}
						</div>
					</SettingRow>

					<SectionTitle label="settings.cards.section.dish" />
					<Choice
						label="settings.cards.framing"
						value={d.framing}
						options={["centred", "closeup", "side"]}
						onChange={(v) =>
							set({
								framing: v as CardDesign["framing"],
								...(v === "closeup" && d.size < 110 ? { size: 121, rotation: -14 } : {}),
								...(v === "centred" && d.size > 110 ? { size: 92, rotation: 0 } : {}),
							})
						}
					/>
					<Range label="settings.cards.size" value={designed ? d.size : 92} min={70} max={150} step={1} format={(v) => `${v} %`} onChange={(v) => set({ size: v })} />
					<SettingRow label={t("settings.cards.popOut")} htmlFor="card-pop-out" control={<Switch id="card-pop-out" checked={d.popOut} onCheckedChange={(on) => set({ popOut: !!on })} />} />
					<SettingRow label={t("settings.cards.outline")} htmlFor="card-outline" control={<Switch id="card-outline" checked={d.outline} onCheckedChange={(on) => set({ outline: !!on })} />} />
					{more && d.outline && (
						<>
							<Range label="settings.cards.outlineWidth" value={d.outlineWidth} min={0.5} max={5} step={0.1} format={(v) => `${v.toFixed(1)} %`} onChange={(v) => set({ outlineWidth: v })} />
							<SettingRow
								label={t("settings.cards.outlineColor")}
								control={<Swatches label="settings.cards.outlineColor" colors={OUTLINE_COLORS} value={d.outlineColor} onChange={(v) => set({ outlineColor: v })} />}
							/>
						</>
					)}
					<Choice label="settings.cards.shadow" value={d.shadow} options={["none", "soft", "hard"]} onChange={(v) => set({ shadow: v as CardDesign["shadow"] })} />
					{more && d.shadow !== "none" && (
						<Range
							label="settings.cards.shadowStrength"
							value={Math.round(d.shadowStrength * 100)}
							min={0}
							max={100}
							step={1}
							format={(v) => `${v} %`}
							onChange={(v) => set({ shadowStrength: v / 100 })}
						/>
					)}
					{more && (
						<>
							<Range label="settings.cards.positionX" value={d.offsetX} min={-40} max={40} step={1} format={(v) => `${v}`} onChange={(v) => set({ offsetX: v })} />
							<Range label="settings.cards.positionY" value={d.offsetY} min={-40} max={40} step={1} format={(v) => `${v}`} onChange={(v) => set({ offsetY: v })} />
							<Range label="settings.cards.rotation" value={d.rotation} min={-45} max={45} step={1} format={(v) => `${v}°`} onChange={(v) => set({ rotation: v })} />
							{d.popOut && <Range label="settings.cards.overflow" value={d.overflow} min={0} max={30} step={1} format={(v) => `${v} %`} onChange={(v) => set({ overflow: v })} />}
						</>
					)}

					<SectionTitle label="settings.cards.section.background" />
					<Choice
						label="settings.cards.background"
						value={d.kind === "aura" ? "aura" : d.background}
						options={["solid", "gradient", "aura"]}
						onChange={(v) => set({ background: v as CardDesign["background"] })}
					/>
					<SettingRow
						label={t("settings.cards.color")}
						control={<Segmented label="settings.cards.color" value={d.colorSource} options={["auto", "fixed"]} onChange={(v) => set({ colorSource: v as CardDesign["colorSource"] })} />}
					>
						{d.colorSource === "auto" ? (
							<Segmented label="settings.cards.palette" value={d.palette} options={["pastel", "natural", "vivid", "neutral"]} onChange={(v) => set({ palette: v as CardDesign["palette"] })} />
						) : (
							<Swatches label="settings.cards.color" colors={FIXED_COLORS} value={d.fixedColor} onChange={(v) => set({ fixedColor: v })} />
						)}
					</SettingRow>
					<SettingRow
						label={t("settings.cards.pattern")}
						htmlFor="card-pattern"
						control={
							<Select value={d.pattern} onValueChange={(v) => set({ pattern: v as CardDesign["pattern"] })}>
								<SelectTrigger id="card-pattern" size="sm" className="min-w-36">
									<SelectValue />
								</SelectTrigger>
								<SelectContent align="end">
									{(["none", "tablecloth", "stripes", "dots", "grid"] as const).map((p) => (
										<SelectItem key={p} value={p}>
											{t(`settings.cards.pattern.${p}` as MessageKey)}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						}
					/>
					{more && d.pattern !== "none" && (
						<>
							<Range label="settings.cards.patternScale" value={d.patternScale} min={6} max={30} step={1} format={(v) => `${v} %`} onChange={(v) => set({ patternScale: v })} />
							<Range
								label="settings.cards.patternOpacity"
								value={Math.round(d.patternOpacity * 100)}
								min={0}
								max={100}
								step={1}
								format={(v) => `${v} %`}
								onChange={(v) => set({ patternOpacity: v / 100 })}
							/>
							<Range label="settings.cards.patternFade" value={d.patternFade} min={30} max={100} step={1} format={(v) => `${v} %`} onChange={(v) => set({ patternFade: v })} />
						</>
					)}
					{more && (
						<SettingRow
							label={t("settings.cards.scheme")}
							control={
								<SegmentedChoice
									size="sm"
									aria-label={t("settings.cards.scheme")}
									value={d.scheme}
									onValueChange={(v) => set({ scheme: v as CardDesign["scheme"] })}
									options={[
										{ value: "system", label: t("common.mode.system") },
										{ value: "light", label: t("common.mode.light") },
										{ value: "dark", label: t("common.mode.dark") },
									]}
								/>
							}
						/>
					)}

					<SectionTitle label="settings.cards.section.card" />
					<Choice label="settings.cards.cardStyle" value={d.cardStyle} options={["flat", "key"]} onChange={(v) => set({ cardStyle: v as CardDesign["cardStyle"] })} />
					<Choice label="settings.cards.align" value={d.align} options={["start", "center"]} onChange={(v) => set({ align: v as CardDesign["align"] })} />
					{more && (
						<>
							<Range label="settings.cards.textSize" value={Math.round(d.textScale * 100)} min={85} max={130} step={5} format={(v) => `${v} %`} onChange={(v) => set({ textScale: v / 100 })} />
							<Choice label="settings.cards.textColor" value={d.textColor} options={["auto", "light", "dark"]} onChange={(v) => set({ textColor: v as CardDesign["textColor"] })} />
							<SettingRow label={t("settings.cards.show")}>
								<div className="flex flex-wrap gap-group">
									{(["servings", "time", "cooked"] as const).map((k) => {
										const key = k === "servings" ? "showServings" : k === "time" ? "showTime" : "showCooked";
										return (
											<label key={k} className="flex items-center gap-2 text-sm text-body">
												<Switch checked={d[key]} onCheckedChange={(on) => set({ [key]: !!on })} />
												{t(`settings.cards.show.${k}` as MessageKey)}
											</label>
										);
									})}
								</div>
							</SettingRow>
							<Choice
								label="settings.cards.aspect"
								value={d.aspect === 0.8 ? "portrait" : d.aspect === 0.75 ? "tall" : "square"}
								options={["square", "portrait", "tall"]}
								onChange={(v) =>
									set({
										aspect: v === "portrait" ? 0.8 : v === "tall" ? 0.75 : 1,
									})
								}
							/>
							<Choice label="settings.cards.corners" value={d.corners} options={["none", "small", "medium", "large"]} onChange={(v) => set({ corners: v as CardDesign["corners"] })} />
							<SettingRow label={t("settings.cards.border")} htmlFor="card-border" control={<Switch id="card-border" checked={d.border} onCheckedChange={(on) => set({ border: !!on })} />} />
						</>
					)}
					<div className="design-more">
						<Button variant="ghost" size="sm" onClick={() => setMore((m) => !m)} aria-expanded={more} data-testid="card-design-more">
							<IconAdjustmentsHorizontal />
							{more ? t("settings.cards.less") : t("settings.cards.more")}
							<IconChevronDown className={cn("transition-transform motion-reduce:transition-none", more && "rotate-180")} />
						</Button>
					</div>
				</>
			)}
			{signedIn && (
				<SettingRow
					label={t("settings.cards.deviceOnly")}
					description={t("settings.cards.deviceOnly.description")}
					htmlFor="card-device-only"
					control={<Switch id="card-device-only" checked={deviceOnly} onCheckedChange={(on) => setCardSettingsDeviceOnly(!!on)} />}
				/>
			)}
			<p className="design-footnote">{t(signedIn && deviceOnly ? "settings.cards.footnote.deviceOnly" : "settings.cards.footnote")}</p>
		</div>
	);
}

function gridClass(d: CardDesign) {
	return d.kind === "aura" ? "cutout-grid" : d.kind === "designed" ? "design-grid" : undefined;
}

/** a design to pick, shown as a small card of that design (show, don't tell); its name under it */
function PresetTile({ id, design, sample, dark, checked, onSelect }: { id: PresetId | "custom"; design: CardDesign; sample: CardRecipe; dark: boolean; checked: boolean; onSelect: () => void }) {
	return (
		<button type="button" role="radio" aria-checked={checked} onClick={onSelect} className="preset-tile" data-preset={id}>
			<span className="preset-thumb" data-dark={dark ? "" : undefined} aria-hidden="true">
				<span className={cn("block", gridClass(design))} style={design.kind === "designed" ? designGridStyle(design) : undefined}>
					<span className="recipe-tile block">
						<RecipeCardView recipe={sample} design={design} dark={dark} />
					</span>
				</span>
			</span>
			<span className="preset-name">{t(`settings.cards.preset.${id}` as MessageKey)}</span>
		</button>
	);
}

/** a heading that starts a block of rows inside the card */
function SectionTitle({ label }: { label: string }) {
	return <h3 className="design-section">{t(label as MessageKey)}</h3>;
}

function Segmented({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
	return (
		<SegmentedChoice
			size="sm"
			aria-label={t(label as MessageKey)}
			value={value}
			onValueChange={onChange}
			options={options.map((o) => ({
				value: o,
				label: t(`${label}.${o}` as MessageKey),
			}))}
		/>
	);
}

function Choice({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
	return <SettingRow label={t(label as MessageKey)} control={<Segmented label={label} value={value} options={options} onChange={onChange} />} />;
}

function Range({
	label,
	value,
	min,
	max,
	step,
	format,
	onChange,
}: {
	label: string;
	value: number;
	min: number;
	max: number;
	step: number;
	format: (v: number) => string;
	onChange: (v: number) => void;
}) {
	const id = React.useId();
	return (
		<SettingRow
			label={t(label as MessageKey)}
			htmlFor={id}
			control={
				<div className="flex w-56 items-center gap-item">
					<Slider id={id} aria-label={t(label as MessageKey)} value={[value]} min={min} max={max} step={step} onValueChange={([v]) => v !== undefined && onChange(v)} />
					<span className="w-12 shrink-0 text-right text-xs tabular-nums text-muted">{format(value)}</span>
				</div>
			}
		/>
	);
}

function Swatches({ label, colors, value, onChange }: { label: string; colors: readonly { id: string; hex: string }[]; value: string; onChange: (v: string) => void }) {
	return (
		<div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t(label as MessageKey)}>
			{colors.map((c) => (
				<button
					key={c.id}
					type="button"
					role="radio"
					aria-checked={value.toLowerCase() === c.hex}
					aria-label={t(`settings.cards.swatch.${c.id}` as MessageKey)}
					title={t(`settings.cards.swatch.${c.id}` as MessageKey)}
					onClick={() => onChange(c.hex)}
					className={cn(
						"size-7 rounded-full border border-line shadow-card transition-transform hover:scale-110 motion-reduce:transition-none",
						value.toLowerCase() === c.hex && "ring-2 ring-accent ring-offset-2 ring-offset-surface",
					)}
					style={{ background: c.hex }}
				/>
			))}
		</div>
	);
}

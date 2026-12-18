#!/usr/bin/env node
/**
 * ds-check: does an app use @panko/ui the way it is meant to? Run it in
 * the app (no dependencies, Node 18+ or Bun):
 *
 *   bunx ds-check src            (or: npx ds-check src)
 *
 * It reads .tsx/.jsx files and reports, with file:line:
 *   arbitrary-value  a made-up value for spacing, radius, colour, shadow or size
 *                    (p-[13px], rounded-[10px], bg-[#fff], text-[0.9rem]…)
 *   hex-colour       a hex colour in a class or a style
 *   raw-spacing      padding, margin or gap bigger than 0.5rem as a number
 *                    (p-4, gap-6, mt-8…): use Page, Section, Stack, Grid,
 *                    Card size, or the role utilities (p-page, gap-group…)
 *   ds-override      a design-system component restyled by className (padding,
 *                    radius, shadow, background, height; width on SheetContent,
 *                    DialogContent, AlertDialogContent and HoverCardContent):
 *                    use its props. A className belongs to the element it is
 *                    on, also in JSX passed in a prop (menu={<Item>…</Item>});
 *                    sizing an icon or a Spinner, and the box of a wrapper
 *                    with no look of its own (ScrollArea, ContextMenuTrigger,
 *                    PointerTooltip…), is not an override
 *   native-picker    <select> or <input type="date|time|datetime-local|month|
 *                    week|color|file">: use Select, DatePicker, FileInput
 *   card-in-card     a Card inside a Card, Dialog, AlertDialog, Sheet or Drawer:
 *                    group with Section, ItemGroup or separators instead
 *   one-primary      two primary Buttons (primary is the default variant) in
 *                    one group of actions: PageHeader, a dialog's or card's
 *                    footer, a ButtonGroup
 *   icon-button      a Button with size="icon…" and no aria-label (nor
 *                    aria-labelledby, title or sr-only text)
 *   section-actions  a Button in a Section's `actions` with a size other than
 *                    sm or icon-sm: Section makes them sm by itself (no size),
 *                    so every section's title sits on the same line
 *
 * Comments are skipped. Inside @panko/ui itself, its components import
 * each other by relative path and count as design-system components too:
 * `bun run ds-check` in packages/ui checks the package, which must pass like any app.
 *
 * Exit code 1 when something is found. To accept one case on purpose, put
 * `ds-check-ignore` (in a comment) on that line or the line above, with why.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";

const EXTENSIONS = new Set([".tsx", ".jsx"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".next", ".git", "coverage"]);

/* ------------------------------------------------------------------ rules */
// a class token with its variants stripped: "md:hover:p-4" → "p-4", and
// "has-[>[data-slot=field]]:p-4" → "p-4" (brackets nest in variants)
function bare(cls) {
	let depth = 0;
	let start = 0;
	for (let i = 0; i < cls.length; i++) {
		if (cls[i] === "[") depth++;
		else if (cls[i] === "]") depth--;
		else if (cls[i] === ":" && depth === 0) start = i + 1;
	}
	return cls.slice(start).replace(/^!|!$/g, "");
}

const ARBITRARY = /^-?(?:p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y|inset|top|right|bottom|left|rounded(?:-(?:t|r|b|l|s|e|tl|tr|br|bl|ss|se|es|ee))?|shadow|bg|text|border(?:-[trblxyse])?|ring|outline|fill|stroke|from|via|to|h|size|leading|tracking|font)-\[/;
const RAW_SPACING = /^-?(?:p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y)-(\d+(?:\.\d+)?)$/;
const OVERRIDE = /^(?:p|px|py|pt|pr|pb|pl|ps|pe|rounded(?:-[a-z]+)?|shadow(?:-[a-z]+)?|bg|h|size|min-h)-|^rounded$|^shadow$/;
// what to use instead, for components whose props replace the usual overrides
const OVERRIDE_HINT = {
	Skeleton: 'give it the shape it stands in for: shape="text|title|control|block|circle", size="sm|md|lg", lines={n}; set only its width (w-1/2, w-24)',
	ChartContainer: 'give it height="xs|sm|md|lg" (or a number of px when the data sets it)',
	SheetContent: 'give a wide details panel size="md|lg|xl" (32/48/64rem) instead of a width',
	Conversation: 'to scroll it inside a card give it height="sm|md|lg"; in SheetBody / DialogBody it needs none',
	ConversationMessage: 'its tone comes from side="start|end"',
	Timeline: 'its density comes from size="sm|md"',
	TimelineMarker: 'its colour comes from variant="neutral|accent|success|warning|destructive"; an icon, initials or an Avatar go inside it as children',
	DialogContent: 'give it size="sm|lg|xl" (24/48/64rem; md 32rem is the default) instead of a width',
	HoverCardContent: 'give a preview with sentences size="md|lg" (24/32rem; sm 16rem is the default) instead of a width, and cut long texts with text-clamp-2 / text-clamp-3',
	AlertDialogContent: 'a confirmation stays narrow: size="sm" for a compact one; content that needs room is a Dialog with size="lg|xl"',
};
// components whose width is a prop: a width class on them is an override too
const WIDTH_OVERRIDE = /^(?:max-w|min-w|w)-/;
const SIZED_WIDTH = new Set(["SheetContent", "DialogContent", "AlertDialogContent", "HoverCardContent"]);
// an icon or a drawing takes its size from a class (size-4 in controls): not an override
const SIZED_BY_CLASS = new Set(["Icon", "Doodle", "Spinner"]);
const HEX = /#[0-9a-fA-F]{3,8}\b/;
const NATIVE_INPUT = /^(?:date|time|datetime-local|month|week|color|file)$/;

function classProblems(token, { dsComponent }) {
	const out = [];
	const b = bare(token);
	if (HEX.test(token)) out.push(["hex-colour", `"${token}": no hex colours; use the colour tokens (bg-paper, text-navy, bg-accent…)`]);
	else if (ARBITRARY.test(b) && /repeating-(?:linear|radial)-gradient/.test(b))
		out.push(["arbitrary-value", `"${token}": no hand-made stripes; use the hatch pattern (class "hatch", or "hatch-tone" with --hatch-color; <ChartHatch> in charts)`]);
	else if (ARBITRARY.test(b)) out.push(["arbitrary-value", `"${token}": no made-up values; use the tokens (sizes, radii and colours of the system)`]);
	const raw = RAW_SPACING.exec(b);
	const override =
		dsComponent &&
		(OVERRIDE.test(b) || (SIZED_WIDTH.has(dsComponent) && WIDTH_OVERRIDE.test(b))) &&
		!b.startsWith("bg-transparent") &&
		!(SIZED_BY_CLASS.has(dsComponent) && /^size-/.test(b));
	if (raw && Number(raw[1]) > 2 && !override)
		out.push(["raw-spacing", `"${token}": no spacing by number; use Page / Section / Stack / Grid / Card size, or p-page, gap-section, gap-group, gap-item, p-card`]);
	if (override)
		out.push(["ds-override", `"${token}" on <${dsComponent}>: don't restyle a design-system component; ${OVERRIDE_HINT[dsComponent] ?? "use its props (size, variant…)"}`]);
	return out;
}

/* --------------------------------------------------------------- scanning */
// every JSX/HTML opening tag: its name, where it starts, and its attribute text.
// Tags nested in an attribute (menu={<Item><Icon className="…" /></Item>}) are
// tags of their own: the scan goes on right after each tag's name.
function* tags(code) {
	const re = /<([A-Za-z][\w.]*)(?=[\s/>])/g;
	let m;
	while ((m = re.exec(code))) {
		let i = m.index + m[0].length;
		let depth = 0;
		let quote = null;
		for (; i < code.length; i++) {
			const c = code[i];
			if (quote) {
				if (c === "\\") i++;
				else if (c === quote) quote = null;
				continue;
			}
			if (c === '"' || c === "'" || c === "`") quote = c;
			else if (c === "{") depth++;
			else if (c === "}" && --depth < 0) break; // a comparison (a<b && c}), not a tag
			else if (c === ">" && depth === 0) break;
		}
		if (depth < 0) continue;
		yield { name: m[1], start: m.index, attrs: code.slice(m.index + m[0].length, i), attrsAt: m.index + m[0].length };
	}
}

// the values of a tag's own attributes ("…" or {…}): only those at depth 0 of
// its attribute text, not the ones of tags nested in an attribute expression
function attribute(attrs, names) {
	const name = new RegExp(`(?:${names.join("|")})\\s*=\\s*`, "y");
	const found = [];
	let depth = 0;
	let quote = null;
	for (let i = 0; i < attrs.length; i++) {
		const c = attrs[i];
		if (quote) {
			if (c === "\\") i++;
			else if (c === quote) quote = null;
			continue;
		}
		if (depth === 0 && (i === 0 || /\s/.test(attrs[i - 1]))) {
			name.lastIndex = i;
			const m = name.exec(attrs);
			if (m) {
				const at = name.lastIndex;
				const open = attrs[at];
				if (open === '"' || open === "'") {
					const end = attrs.indexOf(open, at + 1);
					found.push({ value: attrs.slice(at + 1, end), at: at + 1, expression: false });
					i = end;
					continue;
				}
				if (open === "{") {
					let d = 0;
					let j = at;
					for (; j < attrs.length; j++) {
						if (attrs[j] === "{") d++;
						else if (attrs[j] === "}" && --d === 0) break;
					}
					found.push({ value: attrs.slice(at + 1, j), at: at + 1, expression: true });
					i = j;
					continue;
				}
			}
		}
		if (c === '"' || c === "'" || c === "`") quote = c;
		else if (c === "{") depth++;
		else if (c === "}") depth--;
	}
	return found;
}

// the string literals of an expression (cn("a b", cond && "c")) with their offsets
function strings(expr) {
	const out = [];
	const re = /(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
	let m;
	while ((m = re.exec(expr))) out.push({ value: m[2].replace(/\$\{[^}]*\}/g, " "), at: m.index + 1 });
	return out;
}

function lineOf(code, index) {
	let line = 1;
	for (let i = 0; i < index; i++) if (code.charCodeAt(i) === 10) line++;
	return line;
}

// the design system's own sources: inside @panko/ui its components
// import each other by relative path, and restyling one there is an override too
const packageNames = new Map();
function packageName(dir) {
	if (!packageNames.has(dir)) {
		const manifest = join(dir, "package.json");
		const parent = dirname(dir);
		packageNames.set(
			dir,
			existsSync(manifest) ? (JSON.parse(readFileSync(manifest, "utf8")).name ?? null) : parent === dir ? null : packageName(parent),
		);
	}
	return packageNames.get(dir);
}
function isDsModule(specifier, file) {
	if (specifier === "@panko/ui/react") return true;
	if (!specifier.startsWith(".") || packageName(dirname(resolve(file))) !== "@panko/ui") return false;
	const target = resolve(dirname(file), specifier);
	return (target + sep).includes(`${sep}src${sep}react`);
}

function dsNames(code, file) {
	const names = new Set();
	for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g))
		if (isDsModule(m[2], file))
			for (const part of m[1].split(","))
				if (part.trim() && !/^type\s/.test(part.trim())) names.add(part.trim().split(/\s+as\s+/).pop());
	return names;
}

// comments (whole-line // …, /* … */ starting a line or in JSX braces, <!-- … -->)
// are blanked out, keeping every offset, so prose about <select> isn't code
function withoutComments(code) {
	const blank = (text) => text.replace(/[^\n]/g, " ");
	return code
		.replace(/(^[ \t]*|\{[ \t]*)\/\*[\s\S]*?\*\//gm, (m, lead) => lead + blank(m.slice(lead.length)))
		.replace(/^([ \t]*)\/\/.*$/gm, (m, lead) => lead + blank(m.slice(lead.length)))
		.replace(/<!--[\s\S]*?-->/g, blank);
}

// layout helpers whose className is only for placing them (flex-1, col-span…),
// and wrappers with no look of their own, whose className styles the app's own
// box (a scroll box's height, the area a context menu or a pointer readout covers)
const LAYOUT_ONLY = new Set([
	"Page",
	"PageBar",
	"PageHeader",
	"PageFilters",
	"Section",
	"Stack",
	"Grid",
	"Split",
	"SplitAside",
	"AspectRatio",
	"CarouselContent",
	"Collapsible",
	"CollapsibleContent",
	"ContextMenuTrigger",
	"PointerTooltip",
	"ResizablePanelGroup",
	"ResizablePanel",
	"ScrollArea",
]);

function check(file, source) {
	const problems = [];
	const lines = source.split("\n");
	const code = withoutComments(source);
	const ignored = (line) => /ds-check-ignore/.test(lines[line - 1] ?? "") || /ds-check-ignore/.test(lines[line - 2] ?? "");
	const ds = dsNames(code, file);
	const report = (index, rule, message) => {
		const line = lineOf(code, index);
		if (!ignored(line)) problems.push({ file, line, rule, message });
	};

	for (const tag of tags(code)) {
		// native pickers
		if (tag.name === "select") report(tag.start, "native-picker", "<select>: use Select (or NativeSelect only on pages without JavaScript)");
		if (tag.name === "input") {
			const type = attribute(tag.attrs, ["type"])[0];
			if (type && !type.expression && NATIVE_INPUT.test(type.value.trim()))
				report(tag.start, "native-picker", `<input type="${type.value}">: use DatePicker or FileInput`);
		}
		const dsComponent = ds.has(tag.name) && !LAYOUT_ONLY.has(tag.name) ? tag.name : null;
		for (const attr of attribute(tag.attrs, ["className", "class", "class:list"])) {
			const parts = attr.expression ? strings(attr.value) : [{ value: attr.value, at: 0 }];
			for (const part of parts) {
				for (const m of part.value.matchAll(/\S+/g)) {
					for (const [rule, message] of classProblems(m[0], { dsComponent }))
						report(tag.attrsAt + attr.at + part.at + m.index, rule, message);
				}
			}
		}
		// hex colours in style
		for (const attr of attribute(tag.attrs, ["style"])) {
			const hex = HEX.exec(attr.value);
			if (hex) report(tag.attrsAt + attr.at + hex.index, "hex-colour", `style with ${hex[0]}: no hex colours; use the colour tokens (var(--color-…))`);
		}
	}
	structure(code, ds, report);
	return problems;
}

/* -------------------------------------------------- what is inside what */
// the rules that depend on nesting: a card in a card, two primary buttons in
// one group of actions, an icon button nobody can name
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
// surfaces with edges of their own: a Card inside one is borders on borders
const CARD_SURFACES = new Set(["Card", "DialogContent", "AlertDialogContent", "SheetContent", "DrawerContent"]);
// a group of actions: its buttons share one emphasis (the outermost one counts,
// so the two ButtonGroups of a PageHeader are one group)
const ACTION_GROUPS = new Set(["PageHeader", "CardFooter", "DialogFooter", "AlertDialogFooter", "SheetFooter", "DrawerFooter", "ButtonGroup"]);

function structure(code, ds, report) {
	const closes = [...code.matchAll(/<\/([A-Za-z][\w.]*)\s*>/g)].map((m) => ({ close: true, name: m[1], start: m.index, end: m.index + m[0].length }));
	const events = [...[...tags(code)].map((t) => ({ ...t, close: false })), ...closes].sort((a, b) => a.start - b.start);
	const stack = [];
	const primaries = new Map(); // a group element → its primary buttons so far
	const iconButton = (el, content) => {
		// props spread in ({...props}): its name may come from there
		const named = attribute(el.attrs, ["aria-label", "aria-labelledby", "title"]).length > 0 || /\{\s*\.\.\./.test(el.attrs) || /\bsr-only\b/.test(content);
		if (!named)
			report(el.start, "icon-button", "an icon-only Button with no name: give it an aria-label (and a Tooltip) — or a text label if no universal icon says it");
	};
	for (const ev of events) {
		if (ev.close) {
			const at = stack.findLastIndex((el) => el.name === ev.name);
			if (at < 0) continue;
			const [el] = stack.splice(at);
			if (el.iconButton) iconButton(el, code.slice(el.contentAt, ev.start));
			continue;
		}
		const isDs = ds.has(ev.name);
		const selfClosing = /\/\s*$/.test(ev.attrs);
		const el = { name: ev.name, start: ev.start, attrs: ev.attrs, attrsAt: ev.attrsAt, contentAt: ev.attrsAt + ev.attrs.length + 1 };
		if (isDs && ev.name === "Card") {
			const outer = stack.find((a) => a.ds && CARD_SURFACES.has(a.name));
			if (outer)
				report(ev.start, "card-in-card", `a Card inside a ${outer.name}: group with Section, ItemGroup or a separator instead (borders on borders)`);
		}
		// a split button (the action, a separator, its menu): one action, however many primaries
		if (isDs && ev.name === "ButtonGroupSeparator") {
			const group = stack.find((a) => a.ds && ACTION_GROUPS.has(a.name));
			if (group) group.split = true;
		}
		if (isDs && ev.name === "Button") {
			const variant = attribute(ev.attrs, ["variant"])[0];
			const primary = !variant || (!variant.expression && variant.value.trim() === "primary");
			const group = stack.find((a) => a.ds && ACTION_GROUPS.has(a.name));
			if (primary && group && !group.split) {
				const count = (primaries.get(group) ?? 0) + 1;
				primaries.set(group, count);
				if (count === 2)
					report(ev.start, "one-primary", `a second primary Button in one ${group.name}: one main action per group — the others outline or ghost (Button is primary by default)`);
			}
			const size = attribute(ev.attrs, ["size"])[0];
			// in a Section's actions (its title row): sm, which Section sets by itself
			const section = stack.find(
				(a) =>
					a.ds &&
					a.name === "Section" &&
					attribute(a.attrs, ["actions"]).some((attr) => ev.start >= a.attrsAt + attr.at && ev.start < a.attrsAt + attr.at + attr.value.length),
			);
			if (section && size && !(!size.expression && /^(sm|icon-sm)$/.test(size.value.trim())))
				report(ev.start, "section-actions", `a ${size.expression ? "computed" : `"${size.value.trim()}"`} size on a Button in a Section's actions: leave the size out (Section makes them sm), so every section's title sits on the same line`);
			if (size && !size.expression && /^icon/.test(size.value.trim())) {
				if (selfClosing) iconButton(el, "");
				else el.iconButton = true;
			}
		}
		if (!selfClosing && !VOID.has(ev.name)) stack.push({ ...el, ds: isDs });
	}
}

/* -------------------------------------------------------------------- run */
function files(path) {
	const st = statSync(path);
	if (st.isFile()) return EXTENSIONS.has(extname(path)) ? [path] : [];
	return readdirSync(path).flatMap((name) => (SKIP_DIRS.has(name) || name.startsWith(".") ? [] : files(join(path, name))));
}

const targets = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const all = (targets.length ? targets : ["src"]).flatMap(files);
const problems = all.flatMap((f) => check(relative(process.cwd(), f), readFileSync(f, "utf8")));
for (const p of problems) console.log(`${p.file}:${p.line}  ${p.rule}  ${p.message}`);
const byRule = problems.reduce((acc, p) => ({ ...acc, [p.rule]: (acc[p.rule] ?? 0) + 1 }), {});
console.log(
	problems.length
		? `\nds-check: ${problems.length} problem(s) in ${new Set(problems.map((p) => p.file)).size} file(s) — ${Object.entries(byRule)
				.map(([r, n]) => `${r} ${n}`)
				.join(", ")}. See @panko/ui/AGENTS.md.`
		: `ds-check: ${all.length} file(s), all good.`,
);
process.exit(problems.length ? 1 : 0);

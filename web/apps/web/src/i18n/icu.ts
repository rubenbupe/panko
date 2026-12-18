/**
 * Minimal ICU MessageFormat (no dependencies), the subset the catalogs use:
 *
 * - `{name}` arguments; `{name, number}` formats a number for the locale.
 * - `{name, plural, =0 {…} one {…} other {…}}` (optional `offset:n`), `{name, selectordinal, …}` and
 *   `{name, select, a {…} other {…}}`, nested and several per message. `#` inside a plural is the number
 *   (minus the offset), formatted for the locale.
 * - Apostrophe quoting as ICU's default: `''` is one apostrophe; `'` before `{`, `}` (or `#` inside a plural)
 *   starts literal text up to the next `'`; any other apostrophe is literal (`don't`).
 *
 * Unknown plural categories fall back to `other`; a missing argument is left as `{name}`.
 */

export type IcuNode =
	| string
	| { type: "arg"; name: string; format?: "number" }
	| { type: "pound" }
	| { type: "plural" | "selectordinal"; name: string; offset: number; options: Record<string, IcuNode[]> }
	| { type: "select"; name: string; options: Record<string, IcuNode[]> };

export class IcuSyntaxError extends Error {}

/** Parses a message; throws IcuSyntaxError on invalid syntax. */
export function parseIcu(message: string): IcuNode[] {
	let i = 0;
	const s = message;
	const fail = (what: string): never => {
		throw new IcuSyntaxError(`${what} at ${i} in ${JSON.stringify(s)}`);
	};
	const ws = () => {
		while (i < s.length && /\s/.test(s[i]!)) i++;
	};
	const word = () => {
		const m = /^[^\s{},#]+/.exec(s.slice(i));
		if (!m) fail("expected a name");
		i += m![0].length;
		return m![0];
	};

	function parseMessage(depth: number, inPlural: boolean): IcuNode[] {
		const out: IcuNode[] = [];
		let text = "";
		const flush = () => {
			if (text) out.push(text);
			text = "";
		};
		while (i < s.length) {
			const c = s[i]!;
			if (c === "'") {
				const next = s[i + 1];
				if (next === "'") {
					text += "'";
					i += 2;
				} else if (next === "{" || next === "}" || (inPlural && next === "#")) {
					i++;
					while (i < s.length) {
						if (s[i] === "'") {
							if (s[i + 1] === "'") {
								text += "'";
								i += 2;
								continue;
							}
							i++;
							break;
						}
						text += s[i++];
					}
				} else {
					text += c;
					i++;
				}
			} else if (c === "{") {
				flush();
				out.push(parseArgument(inPlural));
			} else if (c === "}") {
				if (depth === 0) fail("unmatched }");
				break;
			} else if (c === "#" && inPlural) {
				flush();
				out.push({ type: "pound" });
				i++;
			} else {
				text += c;
				i++;
			}
		}
		flush();
		return out;
	}

	function parseOptions(inPlural: boolean, plural: boolean): Record<string, IcuNode[]> {
		const options: Record<string, IcuNode[]> = {};
		ws();
		while (i < s.length && s[i] !== "}") {
			const key = word();
			if (plural ? !/^(=\d+(\.\d+)?|zero|one|two|few|many|other)$/.test(key) : !/^[\w-]+$/.test(key)) fail(`invalid selector ${key}`);
			if (key in options) fail(`repeated selector ${key}`);
			ws();
			if (s[i] !== "{") fail("expected {");
			i++;
			options[key] = parseMessage(1, inPlural);
			if (s[i] !== "}") fail("expected }");
			i++;
			ws();
		}
		if (!("other" in options)) fail("missing other");
		return options;
	}

	function parseArgument(inPlural: boolean): IcuNode {
		i++; // {
		ws();
		const name = word();
		if (!/^\w+$/.test(name)) fail(`invalid argument name ${name}`);
		ws();
		let node: IcuNode;
		if (s[i] === "}") node = { type: "arg", name };
		else {
			if (s[i] !== ",") fail("expected , or }");
			i++;
			ws();
			const type = word();
			ws();
			if (type === "number") {
				node = { type: "arg", name, format: "number" };
			} else if (type === "plural" || type === "selectordinal" || type === "select") {
				if (s[i] !== ",") fail("expected ,");
				i++;
				ws();
				let offset = 0;
				const off = /^offset:\s*(\d+)/.exec(s.slice(i));
				if (off && type !== "select") {
					offset = Number(off[1]);
					i += off[0].length;
				}
				node =
					type === "select"
						? { type, name, options: parseOptions(inPlural, false) }
						: { type, name, offset, options: parseOptions(true, true) };
			} else return fail(`unsupported type ${type}`);
			ws();
		}
		if (s[i] !== "}") fail("expected }");
		i++;
		return node;
	}

	const out = parseMessage(0, false);
	if (i < s.length) fail("unexpected }");
	return out;
}

export interface IcuContext {
	locale: string;
	formatNumber: (n: number) => string;
}

const pluralRules = new Map<string, Intl.PluralRules>();
function pluralRule(locale: string, type: Intl.PluralRuleType) {
	const key = `${locale}|${type}`;
	let r = pluralRules.get(key);
	if (!r) pluralRules.set(key, (r = new Intl.PluralRules(locale, { type })));
	return r;
}

/** Formats parsed nodes; values that aren't strings or numbers (React nodes) are passed through as parts. */
export function formatIcuParts<T>(nodes: IcuNode[], params: Record<string, string | number | T> | undefined, ctx: IcuContext, pound: number | null = null): (string | T)[] {
	const out: (string | T)[] = [];
	const push = (v: string | T) => {
		if (typeof v === "string" && typeof out[out.length - 1] === "string") out[out.length - 1] += v;
		else out.push(v);
	};
	for (const n of nodes) {
		if (typeof n === "string") push(n);
		else if (n.type === "pound") push(pound == null ? "#" : ctx.formatNumber(pound));
		else if (n.type === "arg") {
			const v = params?.[n.name];
			if (v === undefined) push(`{${n.name}}`);
			else push(typeof v === "number" ? ctx.formatNumber(v) : (v as string | T));
		} else if (n.type === "select") {
			const v = String(params?.[n.name] ?? "other");
			for (const p of formatIcuParts(n.options[v] ?? n.options.other!, params, ctx, pound)) push(p);
		} else {
			const value = Number(params?.[n.name] ?? 0);
			const exact = n.options[`=${value}`];
			const shown = value - n.offset;
			const branch = exact ?? n.options[pluralRule(ctx.locale, n.type === "plural" ? "cardinal" : "ordinal").select(shown)] ?? n.options.other!;
			for (const p of formatIcuParts(branch, params, ctx, shown)) push(p);
		}
	}
	return out;
}

/** Argument names used by a message (for catalog checks). */
export function icuArguments(nodes: IcuNode[], into = new Set<string>()): Set<string> {
	for (const n of nodes) {
		if (typeof n === "string" || n.type === "pound") continue;
		into.add(n.name);
		if (n.type !== "arg") for (const o of Object.values(n.options)) icuArguments(o, into);
	}
	return into;
}

/** Plural/selectordinal blocks of a message with their selectors (for catalog checks). */
export function icuPlurals(nodes: IcuNode[], into: { name: string; type: "plural" | "selectordinal"; keys: string[] }[] = []) {
	for (const n of nodes) {
		if (typeof n === "string" || n.type === "pound" || n.type === "arg") continue;
		if (n.type !== "select") into.push({ name: n.name, type: n.type, keys: Object.keys(n.options) });
		for (const o of Object.values(n.options)) icuPlurals(o, into);
	}
	return into;
}

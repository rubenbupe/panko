/** A line diff (LCS) for the edit history's ingredients and steps, with unchanged runs folded into chunks. */

export type DiffLine = { kind: "same" | "add" | "del"; text: string };
/** what the history shows: changed lines, short unchanged context, and folded runs of unchanged lines */
export type DiffChunk = { kind: "line"; line: DiffLine } | { kind: "fold"; lines: DiffLine[] };

export function diffLines(before: string[], after: string[]): DiffLine[] {
	// common prefix and suffix first: most edits touch a few lines of a long list
	let start = 0;
	while (start < before.length && start < after.length && before[start] === after[start]) start++;
	let endB = before.length;
	let endA = after.length;
	while (endB > start && endA > start && before[endB - 1] === after[endA - 1]) {
		endB--;
		endA--;
	}
	const a = before.slice(start, endB);
	const b = after.slice(start, endA);
	// LCS table over the middle
	const n = a.length;
	const m = b.length;
	const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
	for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
	const middle: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < n || j < m) {
		if (i < n && j < m && a[i] === b[j]) {
			middle.push({ kind: "same", text: a[i]! });
			i++;
			j++;
		} else if (i < n && (j >= m || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) middle.push({ kind: "del", text: a[i++]! });
		else middle.push({ kind: "add", text: b[j++]! });
	}
	return [...before.slice(0, start).map((text) => ({ kind: "same" as const, text })), ...middle, ...after.slice(endA).map((text) => ({ kind: "same" as const, text }))];
}

/** keeps `context` unchanged lines beside each change (and every section header); longer unchanged runs fold */
export function chunkDiff(lines: DiffLine[], isHeader: (text: string) => boolean = () => false, context = 1): DiffChunk[] {
	const keep = lines.map((l) => l.kind !== "same" || isHeader(l.text));
	lines.forEach((l, i) => {
		if (l.kind === "same") return;
		for (let k = 1; k <= context; k++) {
			if (i - k >= 0) keep[i - k] = true;
			if (i + k < lines.length) keep[i + k] = true;
		}
	});
	const out: DiffChunk[] = [];
	let run: DiffLine[] = [];
	const flush = () => {
		// a fold of one line takes as much room as the line: show it
		if (run.length === 1) out.push({ kind: "line", line: run[0]! });
		else if (run.length) out.push({ kind: "fold", lines: run });
		run = [];
	};
	lines.forEach((l, i) => {
		if (keep[i]) {
			flush();
			out.push({ kind: "line", line: l });
		} else run.push(l);
	});
	flush();
	return out;
}

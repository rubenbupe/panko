/**
 * ds-check on small fixtures written to a temporary app: what it reports, and
 * what it must not (bun test scripts).
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = join(import.meta.dir, "ds-check.mjs");
const app = mkdtempSync(join(tmpdir(), "ds-check-"));
afterAll(() => rmSync(app, { recursive: true, force: true }));

/** runs ds-check over one file in the app; the reported lines, without the summary */
function check(name: string, code: string): string[] {
	const dir = join(app, name);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "page.tsx"), code);
	const run = spawnSync("node", [script, dir], { cwd: app, encoding: "utf8" });
	return run.stdout
		.split("\n")
		.filter((line) => /:\d+ {2}/.test(line))
		.map((line) => line.replace(/^.*?page\.tsx/, "page.tsx").replace(/: (no|don't) .*$/, ""));
}

const imports = `import { Button, DropdownMenuItem, ScrollArea, Spinner, TableHeadSort } from "@panko/ui/react";
import { IconArrowUp } from "@tabler/icons-react";
`;

describe("ds-check", () => {
	test("a className in JSX passed in a prop belongs to its own element", () => {
		const found = check(
			"nested",
			`${imports}export const A = () => (
	<TableHeadSort direction="asc" menu={<DropdownMenuItem><IconArrowUp className="size-4" /> Asc</DropdownMenuItem>} className="flex-1">
		Name
	</TableHeadSort>
);
export const B = () => <TableHeadSort menu={<DropdownMenuItem className="px-4">Asc</DropdownMenuItem>}>Name</TableHeadSort>;
`,
		);
		expect(found).toEqual([`page.tsx:8  ds-override  "px-4" on <DropdownMenuItem>`]);
	});

	test("a comparison in an attribute is not a tag", () => {
		expect(check("comparison", `${imports}export const C = (a: number, b: number) => <div title={a<b && "x"} className="p-4" />;\n`)).toEqual([
			`page.tsx:3  raw-spacing  "p-4"`,
		]);
	});

	test("comments are not code", () => {
		const found = check(
			"comments",
			`${imports}// a native <select> would not do here
/* nor an <input type="date"> */
export const D = () => <Button className="h-12">{/* <select> */}Save</Button>;
`,
		);
		expect(found).toEqual([`page.tsx:5  ds-override  "h-12" on <Button>`]);
	});

	test("variants with nested brackets are stripped", () => {
		expect(check("variants", `export const E = () => <label className="has-[>[data-slot=field]]:p-4" />;\n`)).toEqual([`page.tsx:1  raw-spacing  "has-[>[data-slot=field]]:p-4"`]);
	});

	test("sizing a Spinner or a wrapper's box is not an override", () => {
		expect(check("sizes", `${imports}export const F = () => <ScrollArea className="h-72"><Spinner className="size-6" /></ScrollArea>;\n`)).toEqual([]);
	});

	test("a width on a HoverCardContent is an override: it has sizes", () => {
		const found = check(
			"hover-card-width",
			`import { HoverCardContent } from "@panko/ui/react";
export const H = () => <HoverCardContent className="w-96">Notes</HoverCardContent>;
export const I = () => <HoverCardContent size="md" className="flex flex-col">Notes</HoverCardContent>;
`,
		);
		expect(found).toEqual([`page.tsx:2  ds-override  "w-96" on <HoverCardContent>`]);
	});

	// the line and the rule, without the message
	const rules = (found: string[]) => found.map((line) => line.split("  ").slice(0, 2).join("  "));

	test("a Card inside a Card, Dialog or Sheet is a card in a card", () => {
		const found = check(
			"card-in-card",
			`import { Card, CardContent, DialogContent, SheetContent, Section } from "@panko/ui/react";
export const A = () => (
	<Card>
		<CardContent>
			<Card size="sm">Inner</Card>
		</CardContent>
	</Card>
);
export const B = () => <DialogContent><Card>In a dialog</Card></DialogContent>;
export const C = () => <SheetContent><Section title="Fine">No card</Section></SheetContent>;
export const D = () => (
	<>
		<Card>One</Card>
		<Card>Its sibling, not inside it</Card>
	</>
);
`,
		);
		expect(rules(found)).toEqual(["page.tsx:5  card-in-card", "page.tsx:9  card-in-card"]);
	});

	test("two primary Buttons in one group of actions; a split button is one", () => {
		const found = check(
			"one-primary",
			`import { Button, ButtonGroup, ButtonGroupSeparator, DialogFooter, PageHeader } from "@panko/ui/react";
export const A = () => (
	<DialogFooter>
		<Button>Save</Button>
		<Button>Save and close</Button>
	</DialogFooter>
);
export const B = () => (
	<PageHeader
		title="Lead"
		actions={
			<>
				<ButtonGroup><Button variant="outline">Prev</Button><Button variant="outline">Next</Button></ButtonGroup>
				<ButtonGroup><Button variant="destructive-outline">Delete</Button><Button>Save</Button></ButtonGroup>
			</>
		}
	/>
);
export const C = () => (
	<ButtonGroup>
		<Button>Download PDF</Button>
		<ButtonGroupSeparator />
		<Button size="icon" aria-label="More formats">v</Button>
	</ButtonGroup>
);
export const D = () => (
	<DialogFooter>
		<Button variant={busy ? "outline" : "primary"}>Retry</Button>
		<Button>Done</Button>
	</DialogFooter>
);
`,
		);
		expect(rules(found)).toEqual(["page.tsx:5  one-primary"]);
	});

	test("an icon-only Button needs a name", () => {
		const found = check(
			"icon-button",
			`import { Button } from "@panko/ui/react";
export const A = () => <Button size="icon"><IconTrash /></Button>;
export const B = () => <Button size="icon-sm" aria-label="Delete"><IconTrash /></Button>;
export const C = () => <Button size="icon"><IconTrash /><span className="sr-only">Delete</span></Button>;
export const D = (props) => <Button size="icon" {...props} />;
export const E = () => <Button size="icon" variant="ghost" />;
export const F = () => <Button>Delete</Button>;
`,
		);
		expect(rules(found)).toEqual(["page.tsx:2  icon-button", "page.tsx:6  icon-button"]);
	});

	test("a Button in a Section's actions takes no size but sm", () => {
		const found = check(
			"section-actions",
			`import { Button, Section } from "@panko/ui/react";
export const A = () => (
	<Section
		title="Clients"
		actions={
			<>
				<Button variant="ghost">See all</Button>
				<Button size="sm">Add</Button>
				<Button size="md">Export</Button>
				<Button size="icon" aria-label="More" />
			</>
		}
	>
		<Button size="lg">In the content: fine</Button>
	</Section>
);
`,
		);
		expect(rules(found)).toEqual(["page.tsx:9  section-actions", "page.tsx:10  section-actions"]);
	});

	test("ds-check-ignore on the line above accepts one case", () => {
		expect(check("ignore", `export const G = () => (\n\t// ds-check-ignore: the stage of a demo\n\t<div className="p-40" />\n);\n`)).toEqual([]);
	});
});

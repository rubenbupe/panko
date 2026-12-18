// the little bit of Node that sw-plugin.ts uses at build time (without adding @types/node)
declare module "node:fs" {
	export function readdirSync(path: string): string[];
	export function statSync(path: string): { isDirectory(): boolean };
}
declare const process: { env: Record<string, string | undefined> };

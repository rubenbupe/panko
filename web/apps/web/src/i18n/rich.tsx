import * as React from "react";
import { formatParts, getLang, type MessageKey } from "./index";

/**
 * Like `t()`, but arguments can be React nodes (bold text, links, buttons inside a sentence):
 * `tr("recipe.deleteConfirm", { title: <strong>{recipe.title}</strong> })`.
 */
export function tr(key: MessageKey, params: Record<string, React.ReactNode>): React.ReactNode {
	const values: Record<string, string | number | React.ReactNode> = {};
	for (const [k, v] of Object.entries(params)) values[k] = v ?? "";
	return formatParts<React.ReactNode>(getLang(), key, values as Record<string, string | number | React.ReactNode>).map((p, i) => (typeof p === "string" ? p : <React.Fragment key={i}>{p}</React.Fragment>));
}

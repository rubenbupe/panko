import type { Role } from "../data/api";
import { formatDate, t } from "../i18n";

export const roleLabel = (r: Role) => t(`account.role.${r}`);
export const roleHint = (r: Role) => t(`account.roleHint.${r}`);

export const dateTime = (ms: number | null | undefined) => (ms ? formatDate(ms, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
export const dateOnly = (ms: number | null | undefined) => (ms ? formatDate(ms, { day: "numeric", month: "short", year: "numeric" }) : "—");

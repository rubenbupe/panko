/**
 * Built-in texts of the @panko/ui components (their `labels` props), in the current language. Functions, not
 * constants: they are evaluated at render time, after the language has been chosen.
 */
import { PANKO_ACCENTS, type CopyLabels, type DatePickerLabels, type FactLabels, type FileInputLabels, type Mode, type PankoAccent, type SidebarUserLabels, type TimelineLabels } from "@panko/ui/react";
import { t } from "./index";

export const copyLabels = (): CopyLabels => ({ copy: t("common.copy"), copied: t("common.ds.copied"), failed: t("common.ds.copyFailed") });
export const datePickerLabels = (): DatePickerLabels => ({ placeholder: t("common.ds.datePlaceholder"), clear: t("common.ds.dateClear") });
export const factLabels = (): FactLabels => ({ ...copyLabels(), empty: t("common.ds.factEmpty"), more: t("common.ds.factMore"), fewer: t("common.ds.factFewer"), primary: t("common.ds.factPrimary") });
export const timelineLabels = (): TimelineLabels => ({ loadMore: t("common.ds.timelineLoadMore"), loading: t("common.ds.timelineLoading"), error: t("common.ds.timelineError"), retry: t("common.ds.timelineRetry") });
export const stepperLabels = () => ({ decrease: t("common.ds.decrease"), increase: t("common.ds.increase") });
export const fileInputLabels = (): FileInputLabels => ({
	choose: t("common.ds.fileChoose"),
	chooseMultiple: t("common.ds.fileChooseMultiple"),
	placeholder: t("common.ds.filePlaceholder"),
	clear: t("common.ds.fileClear"),
	clearMultiple: t("common.ds.fileClearMultiple"),
	count: (n: number) => t("common.ds.fileCount", { count: n }),
});
export const modeLabels = (): Record<Mode, string> => ({ light: t("common.mode.light"), system: t("common.mode.system"), dark: t("common.mode.dark") });
export const sidebarUserLabels = (): SidebarUserLabels => ({ account: t("common.account"), theme: t("common.mode.theme"), ...modeLabels(), signOut: t("common.signOut") });
export const accentOptions = () => PANKO_ACCENTS.map((a) => ({ value: a.value, label: t(`common.accent.${a.value}` as `common.accent.${PankoAccent}`) }));

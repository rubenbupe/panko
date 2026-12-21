import { PageBar, PageBarSearch, PageBarTitle, SidebarTrigger, useIsMobile } from "@panko/ui/react";
import { useApp } from "../shell/AppShell";
import { SpaceSwitcher } from "../shell/AccountWidgets";
import { t } from "../i18n";

/**
 * the bar on top of every screen: the menu toggle (on mobile, the space switcher), the page title (its h1 unless `heading={false}`; no breadcrumbs) and the app's search (⌘K).
 * Each screen's actions live in its own content, not here.
 */
export function ScreenBar({
	heading = true,
	search = true,
	children,
}: {
	heading?: boolean;
	/** the app's search button (false on the search page, which has its own field) */
	search?: boolean;
	children: React.ReactNode;
}) {
	const { openSearch } = useApp();
	// on mobile there's no sidebar: navigation uses the bottom tabs
	const mobile = useIsMobile();
	return (
		<PageBar>
			{mobile ? <SpaceSwitcher /> : <SidebarTrigger label={t("common.ds.toggleSidebar")} />}
			<PageBarTitle heading={heading}>
				{children}
			</PageBarTitle>
			{search && <PageBarSearch look="pill" placeholder={t("library.search.button")} label={t("library.search.label")} onOpen={openSearch} />}
		</PageBar>
	);
}

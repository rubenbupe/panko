import { IconApps, IconChevronDown, IconClipboardText, IconDatabaseImport, IconFileTypePdf, IconFolderPlus, IconLink, IconPhoto, IconPlus, IconTag } from "@tabler/icons-react";
import {
	Button,
	ButtonGroup,
	ButtonGroupSeparator,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@panko/ui/react";
import { useImportOptions } from "../data/session";
import { go } from "../router";
import { useApp } from "../shell/AppShell";
import { t } from "../i18n";

/**
 * «Add recipe» as on iOS (AddRecipeMenuItems, and the library's «+» menu): a split button whose main half creates a
 * recipe by hand and whose menu has the other ways in — from a link, the smart imports (photos, text, PDF), from
 * another app or a backup — and, on the library's root, a new folder or tag. The menu never repeats the main action.
 */
export function AddRecipeMenu({ library = false }: { library?: boolean }) {
	const { openImport, newFolder, newTag } = useApp();
	const options = useImportOptions();
	return (
		<ButtonGroup aria-label={t("library.actions.add")}>
			<Button size="md" onClick={() => go("new")}>
				<IconPlus />
				{t("library.actions.add")}
			</Button>
			<ButtonGroupSeparator />
			<DropdownMenu>
				<Tooltip>
					<TooltipTrigger asChild>
						<DropdownMenuTrigger asChild>
							<Button size="icon" aria-label={t("library.add.more")}>
								<IconChevronDown />
							</Button>
						</DropdownMenuTrigger>
					</TooltipTrigger>
					<TooltipContent>{t("library.add.more")}</TooltipContent>
				</Tooltip>
				<DropdownMenuContent align="end">
					{options.url && (
						<>
							<DropdownMenuItem onSelect={() => openImport("url")}>
								<IconLink />
								{t("importer.url.title")}
							</DropdownMenuItem>
							<DropdownMenuSeparator />
						</>
					)}
					<DropdownMenuLabel>{t("library.add.smart")}</DropdownMenuLabel>
					<DropdownMenuGroup>
						{options.aiImage && (
							<DropdownMenuItem onSelect={() => openImport("photo")}>
								<IconPhoto />
								{t("importer.photos.title")}
							</DropdownMenuItem>
						)}
						<DropdownMenuItem onSelect={() => openImport("text")}>
							<IconClipboardText />
							{t("importer.text.title")}
						</DropdownMenuItem>
						{options.aiFile && (
							<DropdownMenuItem onSelect={() => openImport("pdf")}>
								<IconFileTypePdf />
								{t("importer.pdf.title")}
							</DropdownMenuItem>
						)}
					</DropdownMenuGroup>
					<DropdownMenuSeparator />
					<DropdownMenuItem onSelect={() => openImport("app")}>
						<IconApps />
						{t("importer.menu.app")}
					</DropdownMenuItem>
					<DropdownMenuItem onSelect={() => openImport("backup")}>
						<IconDatabaseImport />
						{t("importer.menu.backup")}
					</DropdownMenuItem>
					{library && (
						<>
							<DropdownMenuSeparator />
							<DropdownMenuItem onSelect={() => newFolder()}>
								<IconFolderPlus />
								{t("library.folder.new")}
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => newTag()}>
								<IconTag />
								{t("library.tag.new")}
							</DropdownMenuItem>
						</>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
		</ButtonGroup>
	);
}

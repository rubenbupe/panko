import { IconCheck, IconChevronDown, IconFolder, IconFolderQuestion, IconBook2, IconPlus } from "@tabler/icons-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@panko/ui/react";
import { useCollections, useLibraryCounts, useTags } from "../data/library";
import { useSettings } from "../state/settings";
import { href } from "../router";
import { useApp } from "../shell/AppShell";
import { TagIcon } from "./tags";
import { t } from "../i18n";

/**
 * mobile (no sidebar): the Recipes title opens the list of what can be shown — all, each
 * folder, unfiled and the tags — like the apps' library picker
 */
export function LibraryPicker({ title, folder, tag }: { title: string; folder?: string; tag?: string }) {
	const { newFolder, newTag } = useApp();
	const [settings] = useSettings();
	const counts = useLibraryCounts();
	const folders = useCollections();
	const tags = useTags();
	const isAll = !folder && !tag;

	const Row = ({ to, icon: Icon, name, count, on }: { to: string; icon: React.ComponentType; name: string; count?: number; on: boolean }) => (
		<DropdownMenuItem asChild>
			<a href={href(to)} aria-current={on ? "page" : undefined}>
				<Icon />
				<span className="flex-1 truncate">{name}</span>
				{on ? <IconCheck /> : count !== undefined && <span className="text-muted-foreground tabular-nums">{count}</span>}
			</a>
		</DropdownMenuItem>
	);

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button variant="ghost" size="sm" aria-label={t("library.nav.choose", { name: title })}>
					<span className="truncate">{title}</span>
					<IconChevronDown />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="max-h-96 min-w-64 overflow-y-auto">
				<Row to="recipes" icon={IconBook2} name={t("library.nav.all")} count={counts.all} on={isAll} />
				<DropdownMenuSeparator />
				<DropdownMenuLabel>{t("library.nav.folders")}</DropdownMenuLabel>
				{folders.map((f) => (
					<Row key={f.id} to={`recipes/${f.id}`} icon={IconFolder} name={f.name} count={counts.byCollection.get(f.id) ?? 0} on={folder === f.id} />
				))}
				{settings.showUnsorted && <Row to="recipes/unsorted" icon={IconFolderQuestion} name={t("library.nav.unsorted")} count={counts.unsorted} on={folder === "unsorted"} />}
				<DropdownMenuItem onSelect={() => newFolder()}>
					<IconPlus />
					{t("library.folder.new")}
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuLabel>{t("library.nav.tags")}</DropdownMenuLabel>
				{tags.map((x) => (
					<DropdownMenuItem key={x.id} asChild>
						<a href={href(`tag/${x.id}`)} aria-current={tag === x.id ? "page" : undefined}>
							<TagIcon color={x.color} />
							<span className="flex-1 truncate">{x.name}</span>
							{tag === x.id && <IconCheck />}
						</a>
					</DropdownMenuItem>
				))}
				<DropdownMenuItem onSelect={() => newTag()}>
					<IconPlus />
					{t("library.tag.new")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

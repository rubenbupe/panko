import { IconCloud } from "@tabler/icons-react";
import { Button, Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle, Stack } from "@panko/ui/react";
import { t } from "../i18n";
import { href } from "../router";

/** what a screen that needs an account shows when signed out: an invitation, never a wall */
export function SignInPrompt({ title, description }: { title: string; description: string }) {
	return (
		<Empty>
			<EmptyHeader>
				<EmptyMedia variant="icon">
					<IconCloud />
				</EmptyMedia>
				<EmptyTitle>{title}</EmptyTitle>
				<EmptyDescription>{description}</EmptyDescription>
			</EmptyHeader>
			<EmptyContent>
				<Stack direction="row" gap="item" justify="center">
					<Button asChild>
						<a href={href("sign-in")}>{t("account.signIn")}</a>
					</Button>
					<Button variant="outline" asChild>
						<a href={href("sign-in/register")}>{t("account.createAccount")}</a>
					</Button>
				</Stack>
			</EmptyContent>
		</Empty>
	);
}

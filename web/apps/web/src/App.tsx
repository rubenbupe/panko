import * as React from "react";
import { useRoute } from "./router";
import { AppShell } from "./shell/AppShell";
import { SignIn } from "./screens/SignIn";
import { Recipes } from "./screens/Recipes";
import { RecipeDetail } from "./screens/RecipeDetail";
import { RecipeHistory } from "./screens/RecipeHistory";
import { RecipeEditor } from "./screens/RecipeEditor";
import { Plan } from "./screens/Plan";
import { Shopping } from "./screens/Shopping";
import { Discover } from "./screens/Discover";
import { Account } from "./screens/Account";
import { SettingsScreen } from "./screens/Settings";
import { InviteScreen, ResetPasswordScreen, VerifyEmailScreen } from "./screens/AuthLinks";
import { chooseSpace, getSpaces, useActiveSpaceId } from "./data/session";
import { rememberOpened } from "./state/recents";

export function App() {
	const route = useRoute();
	// ?space=<id> (the MCP's recipe links): that space becomes the active one, when it is one of the account's
	const space = route.query?.get("space") ?? null;
	const active = useActiveSpaceId();
	// the ⌘K search's «recently opened»
	const openedId = route.name === "recipe" ? route.param : undefined;
	React.useEffect(() => {
		if (openedId) rememberOpened(openedId);
	}, [openedId]);
	React.useEffect(() => {
		if (space && space !== active && getSpaces().some((s) => s.id === space)) void chooseSpace(space);
	}, [space, active]);
	if (route.name === "sign-in") return <SignIn key={route.param ?? ""} mode={route.param} />;
	if (route.name === "invite") return <InviteScreen key={route.param} token={route.param ?? ""} />;
	if (route.name === "verify-email") return <VerifyEmailScreen key={route.param} token={route.param ?? ""} />;
	if (route.name === "reset-password") return <ResetPasswordScreen key={route.param} token={route.param ?? ""} />;
	const screen = (() => {
		switch (route.name) {
			case "recipe":
				// #/recipe/<id>/history[/<revisionId>]: the recipe's edit history
				if (route.rest === "history" || route.rest?.startsWith("history/"))
					return <RecipeHistory key={`h-${route.param}`} id={route.param ?? ""} revisionId={route.rest.split("/")[1] || undefined} />;
				return <RecipeDetail key={route.param} id={route.param ?? ""} cook={route.rest === "cook"} />;
			case "new":
				return <RecipeEditor key="new" />;
			case "edit":
				return <RecipeEditor key={`e-${route.param}`} id={route.param} />;
			case "plan":
				return <Plan />;
			case "shopping":
				return <Shopping />;
			case "discover":
				return <Discover />;
			case "account":
				return <Account section={route.param} />;
			case "settings":
				return <SettingsScreen section={route.param} />;
			case "tag":
				return <Recipes key={`t-${route.param}-${route.query?.get("q") ?? ""}`} tag={route.param} query={route.query?.get("q") ?? ""} />;
			default:
				// ?q=<text> (the ⌘K search's «See all»): the list opens showing only what matches it
				return <Recipes key={`f-${route.param}-${route.query?.get("q") ?? ""}`} folder={route.name === "recipes" ? route.param : undefined} query={route.query?.get("q") ?? ""} />;
		}
	})();
	return <AppShell route={route}>{screen}</AppShell>;
}

import * as React from "react";
import { IconAlertTriangle, IconArrowLeft, IconMailCheck } from "@tabler/icons-react";
import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
	Field,
	Input,
	Stack,
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
	toast,
} from "@panko/ui/react";
import { PankoLogo } from "../parts/PankoLogo";
import { t } from "../i18n";
import { go, href } from "../router";
import { authErrorMessage, forgotPassword, getMeta, getPendingInvite, login, register } from "../data/auth";
import type { Meta } from "../data/api";

/**
 * Sign in or create an account on this site's Panko server (same origin, session cookie; AR §3.3, §6.3). Never
 * required: without an account everything works in this browser. Signing in with local data offers to upload it (AR §5.9).
 */
export function SignIn({ mode }: { mode?: string }) {
	const [tab, setTab] = React.useState(mode === "register" ? "register" : mode === "forgot" ? "forgot" : "signin");
	const [meta, setMeta] = React.useState<Meta | null>(null);
	const [email, setEmail] = React.useState("");
	const [password, setPassword] = React.useState("");
	const [name, setName] = React.useState("");
	const pendingInvite = React.useMemo(() => getPendingInvite(), []);
	const [invite, setInvite] = React.useState(pendingInvite ?? "");
	const [busy, setBusy] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);
	const [sent, setSent] = React.useState(false);

	React.useEffect(() => {
		void getMeta().then(setMeta, () => setMeta(null));
	}, []);

	const run = async (e: React.FormEvent, fn: () => Promise<void>) => {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			await fn();
		} catch (err) {
			setError(authErrorMessage(err));
		} finally {
			setBusy(false);
		}
	};

	const signIn = (e: React.FormEvent) =>
		run(e, async () => {
			await login(email, password);
			toast(t("account.signin.done"));
			go("recipes");
		});
	const signUp = (e: React.FormEvent) =>
		run(e, async () => {
			await register({ name, email, password, inviteToken: invite });
			toast(t("account.signin.welcome", { name: name.trim() }));
			go("recipes");
		});
	const forgot = (e: React.FormEvent) =>
		run(e, async () => {
			await forgotPassword(email);
			setSent(true);
		});

	const errorBox = error && (
		<Alert variant="destructive">
			<IconAlertTriangle />
			<AlertTitle>{t("account.signin.failed")}</AlertTitle>
			<AlertDescription>{error}</AlertDescription>
		</Alert>
	);
	const inviteOnly = meta && !meta.openSignup;

	return (
		<main data-slot="sign-in-page" className="grid min-h-svh place-items-center bg-surface p-page">
			<Stack gap="section" className="w-full max-w-sm">
				<Stack direction="row" justify="center">
					<PankoLogo />
				</Stack>
				{pendingInvite && (
					<Alert>
						<IconMailCheck />
						<AlertTitle>{t("account.signin.inviteTitle")}</AlertTitle>
						<AlertDescription>{t("account.signin.inviteBody")}</AlertDescription>
					</Alert>
				)}
				<Tabs
					value={tab}
					onValueChange={(v) => {
						setTab(v);
						setError(null);
						setSent(false);
					}}
				>
					<Stack>
						{tab !== "forgot" && (
							<TabsList variant="segmented" className="w-full">
								<TabsTrigger value="signin" className="flex-1">
									{t("account.signIn")}
								</TabsTrigger>
								<TabsTrigger value="register" className="flex-1">
									{t("account.createAccount")}
								</TabsTrigger>
							</TabsList>
						)}
						<TabsContent value="signin">
							<form onSubmit={(e) => void signIn(e)}>
								<Card>
									<CardHeader>
										<CardTitle role="heading" aria-level={1}>
											{t("account.signin.title")}
										</CardTitle>
									</CardHeader>
									<CardContent>
										<Stack>
											<Field label={t("account.email")} htmlFor="signin-email">
												<Input id="signin-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
											</Field>
											<Field label={t("account.password")} htmlFor="signin-password">
												<Input id="signin-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
											</Field>
											{errorBox}
										</Stack>
									</CardContent>
									<CardFooter>
										<Stack className="w-full" gap="item">
											<Button type="submit" className="w-full" loading={busy}>
												{t("account.signIn")}
											</Button>
											<Button type="button" variant="link" size="sm" className="self-center" onClick={() => setTab("forgot")}>
												{t("account.signin.forgot")}
											</Button>
										</Stack>
									</CardFooter>
								</Card>
							</form>
						</TabsContent>
						<TabsContent value="register">
							<form onSubmit={(e) => void signUp(e)}>
								<Card>
									<CardHeader>
										<CardTitle role="heading" aria-level={1}>
											{t("account.createAccount")}
										</CardTitle>
										{inviteOnly && <CardDescription>{t("account.register.inviteOnly")}</CardDescription>}
									</CardHeader>
									<CardContent>
										<Stack>
											<Field label={t("account.name")} htmlFor="register-name">
												<Input id="register-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
											</Field>
											<Field label={t("account.email")} htmlFor="register-email">
												<Input id="register-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
											</Field>
											<Field label={t("account.password")} htmlFor="register-password" hint={t("account.register.passwordHint")}>
												<Input id="register-password" type="password" autoComplete="new-password" minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} required />
											</Field>
											{!pendingInvite && (
												<Field label={inviteOnly ? t("account.register.invite") : t("account.register.inviteOptional")} htmlFor="register-invite">
													<Input id="register-invite" value={invite} onChange={(e) => setInvite(e.target.value)} required={!!inviteOnly} />
												</Field>
											)}
											{errorBox}
										</Stack>
									</CardContent>
									<CardFooter>
										<Button type="submit" className="w-full" loading={busy}>
											{t("account.createAccount")}
										</Button>
									</CardFooter>
								</Card>
							</form>
						</TabsContent>
						<TabsContent value="forgot">
							<form onSubmit={(e) => void forgot(e)}>
								<Card>
									<CardHeader>
										<CardTitle role="heading" aria-level={1}>
											{t("account.forgot.title")}
										</CardTitle>
										<CardDescription>
											{meta?.emailVerification === "off"
												? t("account.forgot.noMail")
												: t("account.forgot.description")}
										</CardDescription>
									</CardHeader>
									<CardContent>
										<Stack>
											<Field label={t("account.email")} htmlFor="forgot-email">
												<Input id="forgot-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
											</Field>
											{sent && (
												<Alert>
													<IconMailCheck />
													<AlertTitle>{t("account.forgot.sentTitle")}</AlertTitle>
													<AlertDescription>{t("account.forgot.sentBody")}</AlertDescription>
												</Alert>
											)}
											{errorBox}
										</Stack>
									</CardContent>
									<CardFooter>
										<Stack className="w-full" gap="item">
											<Button type="submit" className="w-full" loading={busy} disabled={sent}>
												{t("account.forgot.send")}
											</Button>
											<Button type="button" variant="ghost" size="sm" className="self-center" onClick={() => setTab("signin")}>
												<IconArrowLeft />
												{t("account.forgot.backToSignIn")}
											</Button>
										</Stack>
									</CardFooter>
								</Card>
							</form>
						</TabsContent>
					</Stack>
				</Tabs>
				<Button variant="ghost" asChild className="self-center">
					<a href={href("recipes")}>
						<IconArrowLeft />
						{t("account.continueWithout")}
					</a>
				</Button>
			</Stack>
		</main>
	);
}

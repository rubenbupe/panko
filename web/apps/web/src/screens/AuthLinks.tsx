import * as React from "react";
import { IconAlertTriangle, IconArrowLeft, IconCircleCheck, IconUsers } from "@tabler/icons-react";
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
	Skeleton,
	Stack,
	toast,
} from "@panko/ui/react";
import { PankoLogo } from "../parts/PankoLogo";
import { t } from "../i18n";
import { go, href } from "../router";
import { acceptInvite, authErrorMessage, previewInvite, resetPassword, setPendingInvite, verifyEmail } from "../data/auth";
import { chooseSpace, isOnlineSession, refreshMe, useSession } from "../data/session";
import { syncAll } from "../data/sync";
import type { InvitePreview } from "../data/api";

function Shell({ children }: { children: React.ReactNode }) {
	return (
		<main className="grid min-h-svh place-items-center bg-surface p-page">
			<Stack gap="section" className="w-full max-w-sm">
				<Stack direction="row" justify="center">
					<PankoLogo />
				</Stack>
				{children}
				<Button variant="ghost" asChild className="self-center">
					<a href={href("recipes")}>
						<IconArrowLeft />
						{t("account.links.toRecipes")}
					</a>
				</Button>
			</Stack>
		</main>
	);
}

function ErrorBox({ error }: { error: string | null }) {
	if (!error) return null;
	return (
		<Alert variant="destructive">
			<IconAlertTriangle />
			<AlertTitle>{t("account.signin.failed")}</AlertTitle>
			<AlertDescription>{error}</AlertDescription>
		</Alert>
	);
}

const reason = (r: string | null) => (r === "expired" ? t("account.invite.expired") : r === "used_up" ? t("account.invite.usedUp") : r === "revoked" ? t("account.invite.revoked") : t("account.err.inviteInvalid"));

/** #/invite/{token}: the web fallback for `/i/{token}` (AR §4.1, §11.3) */
export function InviteScreen({ token }: { token: string }) {
	const session = useSession();
	const [preview, setPreview] = React.useState<InvitePreview | null>(null);
	const [error, setError] = React.useState<string | null>(null);
	const [busy, setBusy] = React.useState(false);
	React.useEffect(() => {
		void previewInvite(token).then(setPreview, (e) => setError(authErrorMessage(e)));
	}, [token]);

	const accept = async () => {
		setBusy(true);
		setError(null);
		try {
			const space = await acceptInvite(token);
			await chooseSpace(space.id);
			void syncAll({ refreshSpaces: true });
			toast(t("account.invite.joined", { name: space.name }));
			go("recipes");
		} catch (e) {
			setError(authErrorMessage(e));
		} finally {
			setBusy(false);
		}
	};
	const toAuth = (mode: "register" | "sign-in") => {
		setPendingInvite(token);
		go(mode === "register" ? "sign-in/register" : "sign-in");
	};

	const signup = preview?.kind === "signup";
	return (
		<Shell>
			<Card>
				<CardHeader>
					<CardTitle role="heading" aria-level={1}>
						{signup ? t("account.invite.signupTitle") : preview ? t("account.invite.joinTitle", { name: preview.spaceName ?? "" }) : t("account.register.invite")}
					</CardTitle>
					<CardDescription>
						{!preview && !error && <Skeleton shape="text" className="w-48" />}
						{preview && !signup && t("account.invite.description", { name: preview.invitedBy ?? "", role: preview.role ?? "viewer" })}
						{preview && signup && t("account.invite.signupDescription")}
					</CardDescription>
				</CardHeader>
				<CardContent>
					<Stack>
						{preview && !preview.valid && (
							<Alert variant="warning">
								<IconAlertTriangle />
								<AlertTitle>{t("account.invite.unusable")}</AlertTitle>
								<AlertDescription>{reason(preview.reason)}</AlertDescription>
							</Alert>
						)}
						{isOnlineSession(session) && preview?.valid && !signup && <p className="text-sm text-muted">{t("account.invite.as", { email: session.email })}</p>}
						{isOnlineSession(session) && signup && <p className="text-sm text-muted">{t("account.invite.alreadyAccount", { email: session.email })}</p>}
						<ErrorBox error={error} />
					</Stack>
				</CardContent>
				{preview?.valid && (
					<CardFooter>
						{isOnlineSession(session) ? (
							!signup && (
								<Button className="w-full" loading={busy} onClick={() => void accept()}>
									<IconUsers />
									{t("account.invite.accept")}
								</Button>
							)
						) : (
							<GuestActions signupAllowed={!!preview.signupAllowed} signup={signup} onPick={toAuth} />
						)}
					</CardFooter>
				)}
			</Card>
		</Shell>
	);
}

function GuestActions({ signupAllowed, signup, onPick }: { signupAllowed: boolean; signup: boolean; onPick: (mode: "register" | "sign-in") => void }) {
	return (
		<Stack className="w-full" gap="item">
			{signupAllowed && (
				<Button className="w-full" onClick={() => onPick("register")}>
					{t("account.createAccount")}
				</Button>
			)}
			{!signup && (
				<Button variant="outline" className="w-full" onClick={() => onPick("sign-in")}>
					{t("account.invite.haveAccount")}
				</Button>
			)}
		</Stack>
	);
}

/** /verify-email?token=… (email link, AR §3.4) → #/verify-email/{token} */
export function VerifyEmailScreen({ token }: { token: string }) {
	const [state, setState] = React.useState<"busy" | "ok" | "error">("busy");
	const [error, setError] = React.useState<string | null>(null);
	React.useEffect(() => {
		void verifyEmail(token).then(
			() => {
				setState("ok");
				void refreshMe().catch(() => undefined);
			},
			(e) => {
				setState("error");
				setError(authErrorMessage(e));
			},
		);
	}, [token]);
	return (
		<Shell>
			<Card>
				<CardHeader>
					<CardTitle role="heading" aria-level={1}>
						{t("account.verify.title")}
					</CardTitle>
					<CardDescription>{state === "busy" ? t("account.verify.checking") : state === "ok" ? t("account.verify.ready") : t("account.verify.invalid")}</CardDescription>
				</CardHeader>
				<CardContent>
					{state === "ok" && (
						<Alert>
							<IconCircleCheck />
							<AlertTitle>{t("account.emailVerified")}</AlertTitle>
							<AlertDescription>{t("account.verify.okBody")}</AlertDescription>
						</Alert>
					)}
					<ErrorBox error={error} />
				</CardContent>
			</Card>
		</Shell>
	);
}

/** /reset-password?token=… (link from the email or from an admin) → #/reset-password/{token} */
export function ResetPasswordScreen({ token }: { token: string }) {
	const [password, setPassword] = React.useState("");
	const [repeat, setRepeat] = React.useState("");
	const [busy, setBusy] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);
	const [done, setDone] = React.useState(false);
	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (password !== repeat) return setError(t("account.password.mismatch"));
		setBusy(true);
		setError(null);
		try {
			await resetPassword(token, password);
			setDone(true);
		} catch (err) {
			setError(authErrorMessage(err));
		} finally {
			setBusy(false);
		}
	};
	return (
		<Shell>
			<form onSubmit={(e) => void submit(e)}>
				<Card>
					<CardHeader>
						<CardTitle role="heading" aria-level={1}>
							{t("account.password.new")}
						</CardTitle>
						<CardDescription>{t("account.reset.description")}</CardDescription>
					</CardHeader>
					<CardContent>
						<Stack>
							{done ? (
								<Alert>
									<IconCircleCheck />
									<AlertTitle>{t("account.password.changed")}</AlertTitle>
									<AlertDescription>{t("account.reset.okBody")}</AlertDescription>
								</Alert>
							) : (
								<>
									<Field label={t("account.password.new")} htmlFor="reset-password" hint={t("account.register.passwordHint")}>
										<Input id="reset-password" type="password" autoComplete="new-password" minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} required />
									</Field>
									<Field label={t("account.password.repeat")} htmlFor="reset-repeat">
										<Input id="reset-repeat" type="password" autoComplete="new-password" minLength={10} value={repeat} onChange={(e) => setRepeat(e.target.value)} required />
									</Field>
								</>
							)}
							<ErrorBox error={error} />
						</Stack>
					</CardContent>
					<CardFooter>
						<Button type={done ? "button" : "submit"} className="w-full" loading={busy} onClick={done ? () => go("sign-in") : undefined}>
							{done ? t("account.signIn") : t("account.password.save")}
						</Button>
					</CardFooter>
				</Card>
			</form>
		</Shell>
	);
}

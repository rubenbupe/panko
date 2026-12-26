import { connectCardDesignAccount } from "../state/cardDesign";
import { api, type User } from "./api";
import { getSession, isOnlineSession, refreshMe, subscribeSession, updateUser } from "./session";

/**
 * The card design's account side (docs/ARCHITECTURE.md §4.7): `cardDesign` of `/v1/me`, saved with `PATCH /v1/me`
 * like Card photos; the other devices refresh it on the `me` event. Signed out (or a server without the field) the
 * design is this device's own.
 */
export function installCardDesignSync() {
	connectCardDesignAccount({
		design: () => {
			const s = getSession();
			return s ? s.cardDesign : undefined;
		},
		save: async (value) => {
			const s = getSession();
			if (!isOnlineSession(s)) throw new Error("offline");
			await updateUser(await api<User>("/v1/me", { method: "PATCH", body: { cardDesign: value } }));
		},
		subscribe: subscribeSession,
	});
	// a session kept from before the design was synced (or changed elsewhere while this app was closed): ask once
	if (isOnlineSession(getSession())) void refreshMe().catch(() => undefined);
}

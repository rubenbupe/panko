/**
 * Coordinated tabs (AR §11.3): a single leader tab (Web Locks) runs sync and SSE; the others read from
 * IndexedDB and receive changes over BroadcastChannel (store.ts).
 */
let leader = false;
const listeners = new Set<(leader: boolean) => void>();

export function electLeader() {
	const locks = (navigator as Navigator & { locks?: LockManager }).locks;
	if (!locks) {
		leader = true;
		listeners.forEach((fn) => fn(true));
		return;
	}
	void locks.request("panko-leader", () => {
		leader = true;
		listeners.forEach((fn) => fn(true));
		// held until the tab closes; another tab takes over then
		return new Promise<void>(() => undefined);
	});
}

export const isLeader = () => leader;
export function onLeader(fn: (leader: boolean) => void) {
	listeners.add(fn);
	if (leader) fn(true);
	return () => listeners.delete(fn);
}

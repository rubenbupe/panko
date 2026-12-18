import UIKit
import CryptoKit
import PankoKit

/// Silent push (APNs) for closed-app sync (AR §7.2–7.3). Only on paid-team builds (`PANKO_PAID_TEAM = YES`, which
/// adds the `aps-environment` entitlement); free-team builds never register and rely on `BackgroundSync` alone.
///
/// The server sends a `content-available` push when a space the user belongs to changes (coalesced per device);
/// the app syncs and reloads the widgets. No visible notification permission is asked for: silent push doesn't need it.
@MainActor
enum RemotePush {
    /// `YES` only on paid builds (Info.plist `PankoRemotePush`, from the xcconfig).
    static var isEnabled: Bool {
        !LaunchArgs.isUnitTesting && (Bundle.main.object(forInfoDictionaryKey: "PankoRemotePush") as? String) == "YES"
    }

    /// `sandbox` for development-signed builds (Debug), `production` otherwise (TestFlight/App Store).
    static var environment: String {
        (Bundle.main.object(forInfoDictionaryKey: "PankoAPSEnvironment") as? String) == "development" ? "sandbox" : "production"
    }

    private static let tokenKey = "push.apnsToken"
    private static let uploadedKey = "push.uploaded"

    /// Asks the OS for a device token (on each launch with a session and after signing in).
    static func register() {
        guard isEnabled, AccountStore.shared.isSignedIn else { return }
        UIApplication.shared.registerForRemoteNotifications()
    }

    static func didRegister(deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        UserDefaults.standard.set(hex, forKey: tokenKey)
        Task { await upload() }
    }

    /// `PUT /v1/me/devices/current/push`, skipped when this token is already registered for this session.
    static func upload() async {
        let account = AccountStore.shared
        guard isEnabled, account.isSignedIn, let api = account.api,
              let token = UserDefaults.standard.string(forKey: tokenKey), let session = account.token else { return }
        let topic = Bundle.main.bundleIdentifier ?? ""
        // The server forgets the registration with the device (sign-out), so a new session uploads again.
        let sessionHash = SHA256.hash(data: Data(session.utf8)).prefix(8).map { String(format: "%02x", $0) }.joined()
        let signature = [token, environment, topic, sessionHash].joined(separator: "|")
        guard UserDefaults.standard.string(forKey: uploadedKey) != signature else { return }
        do {
            try await api.send("PUT", "/v1/me/devices/current/push", json: [
                "provider": "apns", "token": .string(token), "environment": .string(environment), "topic": .string(topic),
            ])
            UserDefaults.standard.set(signature, forKey: uploadedKey)
            NSLog("[Push] Registered (\(environment))")
        } catch {
            account.handle(error)
            NSLog("[Push] Registration failed: \(error.localizedDescription)")
        }
    }

    /// A silent push arrived: sync everything within the background budget and reload the widgets.
    static func handle(_ userInfo: [AnyHashable: Any]) async -> UIBackgroundFetchResult {
        guard AccountStore.shared.isSignedIn, (userInfo["t"] as? String) == "sync" else { return .noData }
        NSLog("[Push] Sync push for space \(userInfo["s"] as? String ?? "*")")
        await BackgroundSync.syncWithinBudget()
        return .newData
    }
}

/// App delegate: only the push callbacks (the Mac one adds its menus on top).
class PankoAppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        RemotePush.didRegister(deviceToken: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {
        NSLog("[Push] Could not register: \(error.localizedDescription)")
    }

    func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any]) async -> UIBackgroundFetchResult {
        await RemotePush.handle(userInfo)
    }
}

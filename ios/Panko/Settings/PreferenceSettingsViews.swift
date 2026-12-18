import SwiftUI
import UserNotifications
import PankoKit
#if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
import AlarmKit
#endif

// MARK: - Language

/// Settings → Language. The app language is the system's per-app language (docs/I18N.md §2): iOS stores it, restarts
/// the app when it changes and keeps every catalog (app, widgets, share extension, Siri) in step. An in-app override
/// (writing `AppleLanguages` ourselves) would only apply after a manual restart and leave the extensions in the system
/// language, so this page shows "System" plus the languages the app really ships and opens that system setting.
struct LanguageSettingsView: View {
    @Environment(\.openURL) private var openURL

    /// UI languages (languages.json) that this build has a localization for.
    static var shipped: [String] {
        let bundled = Set(Bundle.main.localizations)
        return Lexicons.uiLanguages.filter { bundled.contains($0) }
    }

    /// Whether a language was chosen for Panko (System → Panko → Language) instead of following the system.
    private var followsSystem: Bool {
        guard let id = Bundle.main.bundleIdentifier else { return true }
        return UserDefaults.standard.persistentDomain(forName: id)?["AppleLanguages"] == nil
    }

    var body: some View {
        let current = PankoLanguage.uiLanguage
        Form {
            Section {
                row(String(localized: "Sistema", comment: "idioma de la app: el del sistema"), selected: followsSystem)
                ForEach(Self.shipped, id: \.self) { code in
                    row(Lexicons.languageName(code), selected: !followsSystem && code == current)
                }
            } footer: {
                Text("Ahora: \(Lexicons.languageName(current))")
            }
            Section {
                Button {
                    if let url = Self.settingsURL { openURL(url) }
                } label: {
                    Label("Cambiar en Ajustes", systemImage: "arrow.up.forward.app")
                }
            } footer: {
                if ProcessInfo.isMac {
                    Text("macOS elige el idioma de cada app en Ajustes del Sistema → General → Idioma y región → Aplicaciones.")
                } else {
                    Text("iOS elige el idioma de cada app en Ajustes → Panko → Idioma. Panko se reinicia al cambiarlo.")
                }
            }
        }
        .navigationTitle("Idioma")
        .navigationBarTitleDisplayMode(.inline)
    }

    /// Tapping a language opens the system setting where it's chosen (the selection lives there).
    private func row(_ title: String, selected: Bool) -> some View {
        Button {
            if !selected, let url = Self.settingsURL { openURL(url) }
        } label: {
            HStack {
                Text(title).foregroundStyle(.primary)
                Spacer()
                if selected { Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(.tint) }
            }
            .contentShape(Rectangle())
        }
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private static var settingsURL: URL? {
        if ProcessInfo.isMac { return URL(string: "x-apple.systempreferences:com.apple.Localization-Settings.extension") }
        return URL(string: UIApplication.openSettingsURLString)
    }
}

// MARK: - Notifications

/// Settings → Notifications: timer alerts (notification or, on iOS 26+, system alarm) and the cooking Live Activity.
struct NotificationSettingsView: View {
    @AppStorage(Prefs.timerAlerts) private var timerAlerts = true
    @AppStorage(Prefs.cookLiveActivity) private var cookLiveActivity = true
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @State private var notifications: UNAuthorizationStatus?
    @State private var alarmsDenied = false

    var body: some View {
        Form {
            Section {
                Toggle(isOn: $timerAlerts) {
                    Text("Avisar al terminar un temporizador")
                    Text(usesAlarms
                         ? "Suena una alarma del sistema aunque Panko esté cerrado."
                         : "Recibes una notificación con sonido cuando termina.")
                }
                if timerAlerts, let status = statusText {
                    LabeledContent("Permiso de notificaciones", value: status)
                }
                if timerAlerts, isDenied {
                    Button { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } } label: {
                        Label("Permitir en Ajustes", systemImage: "arrow.up.forward.app")
                    }
                }
            } header: {
                Text("Temporizadores")
            } footer: {
                Text("Desactivado, los temporizadores solo se ven dentro de la app.")
            }
            // No Live Activities on Mac.
            if !ProcessInfo.isMac {
                Section {
                    Toggle(isOn: $cookLiveActivity) {
                        Text("Actividad en vivo al cocinar")
                        Text("Muestra el paso actual en la pantalla de bloqueo y la Dynamic Island, con Anterior y Siguiente.")
                    }
                } header: {
                    Text("Modo cocina")
                }
            }
        }
        .navigationTitle("Notificaciones")
        .navigationBarTitleDisplayMode(.inline)
        .task { await refresh() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await refresh() } } }
    }

    /// iOS 26+: timers are system alarms (AlarmKit). With alarms denied they fall back to a notification.
    private var usesAlarms: Bool {
        #if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
        if #available(iOS 26.0, *) { return !alarmsDenied }
        #endif
        return false
    }

    private var isDenied: Bool { !usesAlarms && notifications == .denied }

    private var statusText: String? {
        if usesAlarms { return nil }
        switch notifications {
        case .denied: return String(localized: "Denegado", comment: "permiso del sistema")
        case .authorized, .provisional, .ephemeral: return String(localized: "Permitido", comment: "permiso del sistema")
        case .notDetermined: return String(localized: "Se pedirá al crear uno", comment: "permiso del sistema aún sin pedir (temporizador)")
        default: return nil
        }
    }

    private func refresh() async {
        notifications = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        #if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
        if #available(iOS 26.0, *) { alarmsDenied = AlarmManager.shared.authorizationState == .denied }
        #endif
    }
}

// MARK: - Reset

/// Settings → "Reset settings": every preference back to its default after a confirmation. Never touches data.
struct ResetSettingsButton: View {
    @State private var confirming = false
    @State private var done = false

    var body: some View {
        Button(role: .destructive) { confirming = true } label: {
            Text("Restablecer ajustes")
        }
        .confirmationDialog("¿Restablecer los ajustes?", isPresented: $confirming, titleVisibility: .visible) {
            Button("Restablecer ajustes", role: .destructive) {
                Prefs.resetAll()
                done = true
            }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("Las preferencias de este dispositivo vuelven a sus valores por defecto. Tus recetas, el plan, la lista de la compra y tu cuenta no cambian.")
        }
        .alert("Ajustes restablecidos", isPresented: $done) {
            Button("OK", role: .cancel) {}
        }
    }
}

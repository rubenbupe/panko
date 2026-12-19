import SwiftUI
import EventKit
#if targetEnvironment(macCatalyst)
import ServiceManagement
#endif

/// Settings › General › Shopping list › Reminders: one Reminders list per space (None by default) that mirrors that
/// space's shopping list both ways (`RemindersMirror`). Siri's built-in "add milk to the shopping list" goes to
/// Reminders, so it reaches Panko too.
struct RemindersSettingsView: View {
    @Bindable private var account = AccountStore.shared
    @State private var access = EKEventStore.authorizationStatus(for: .reminder)
    @State private var lists: [ReminderList] = []
    @State private var links = RemindersLinks.load()
    @State private var syncing = false
    @State private var lastResult: String?
    #if targetEnvironment(macCatalyst)
    @State private var openAtLogin = SMAppService.mainApp.status
    #endif

    var body: some View {
        Form {
            Section {
                Text("Enlaza una lista de Recordatorios con un espacio y las dos listas tendrán lo mismo: lo que añadas, marques o borres en una cambia también en la otra. Así, lo que le pidas a Siri con «Añade leche a la lista de la compra» llega a Panko.")
                    .font(.callout)
                    .foregroundStyle(.secondary)
            }
            switch access {
            case .fullAccess:
                linkedLists
            case .notDetermined:
                Section {
                    Button("Permitir acceso a Recordatorios") { Task { await requestAccess() } }
                }
            default:
                Section {
                    Text("Panko no tiene acceso a Recordatorios. Permítelo en la app Ajustes.")
                    Button("Abrir Ajustes") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    }
                }
            }
            #if targetEnvironment(macCatalyst)
            Section {
                Toggle("Abrir al iniciar sesión", isOn: Binding(get: { openAtLogin == .enabled || openAtLogin == .requiresApproval },
                                                                 set: setOpenAtLogin))
                if openAtLogin == .requiresApproval {
                    Button("Aprobar en Ajustes del Sistema") { SMAppService.openSystemSettingsLoginItems() }
                }
            } footer: {
                Text("Con Panko abierto, aunque sea en segundo plano, los cambios de Recordatorios llegan a la compra al momento.")
            }
            #endif
        }
        .navigationTitle("Recordatorios")
        .navigationBarTitleDisplayMode(.inline)
        .task { await loadLists() }
    }

    private var linkedLists: some View {
        Group {
            Section {
                ForEach(spaceRows, id: \.key) { row in
                    Picker(row.name, selection: binding(row.key)) {
                        Text("Ninguna", comment: "ninguna lista de Recordatorios").tag(String?.none)
                        // A list mirrors one space at most: lists linked to another space aren't offered.
                        ForEach(lists.filter { links[row.key] == $0.id || !links.values.contains($0.id) }) { list in
                            Text(list.title).tag(Optional(list.id))
                        }
                    }
                }
            } header: {
                Text("Lista enlazada por espacio")
            } footer: {
                Text("Se sincroniza al abrir Panko, mientras está abierto y de vez en cuando en segundo plano. En Atajos tienes la acción «Sincronizar con Recordatorios» para automatizarlo. Al quitar el enlace no se borra nada.")
            }
            if !links.isEmpty {
                Section {
                    Button {
                        Task { await syncNow() }
                    } label: {
                        HStack {
                            Text("Sincronizar ahora")
                            Spacer()
                            if syncing { ProgressView() } else if let lastResult { Text(lastResult).foregroundStyle(.secondary) }
                        }
                    }
                    .disabled(syncing)
                }
            }
        }
    }

    private var spaceRows: [(key: String, name: String)] {
        guard account.isSignedIn else { return [(RemindersLinks.local, RemindersMirror.spaceName(RemindersLinks.local))] }
        return account.spaces.filter(\.canWrite).map { ($0.id, $0.displayName) }
    }

    private func binding(_ space: String) -> Binding<String?> {
        Binding(get: { links[space] }, set: { list in
            links = RemindersLinks.linking(links, space: space, to: list)
            RemindersLinks.save(links)
            lastResult = nil
            RemindersMirror.shared.linksChanged()
        })
    }

    private func requestAccess() async {
        _ = try? await RemindersMirror.shared.eventStore.requestFullAccessToReminders()
        access = EKEventStore.authorizationStatus(for: .reminder)
        await loadLists()
    }

    private func loadLists() async {
        access = EKEventStore.authorizationStatus(for: .reminder)
        guard access == .fullAccess else { return }
        lists = await RemindersMirror.shared.lists() ?? []
        // A linked list that was deleted shows as None (the mirror drops the link).
        let known = Set(lists.map(\.id))
        if !known.isEmpty { links = links.filter { known.contains($0.value) } }
    }

    private func syncNow() async {
        syncing = true
        defer { syncing = false }
        if case .done(let results) = await RemindersMirror.shared.run() {
            let total = results.reduce(0) { $0 + $1.changes }
            lastResult = total == 0 ? String(localized: "Al día", comment: "sincronización al día")
                : String(localized: "\(total) cambios", comment: "cambios sincronizados con Recordatorios")
        }
        links = RemindersLinks.load()
    }

    #if targetEnvironment(macCatalyst)
    private func setOpenAtLogin(_ on: Bool) {
        do {
            if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
        } catch {
            NSLog("[Settings] Open at login: \(error.localizedDescription)")
        }
        openAtLogin = SMAppService.mainApp.status
    }
    #endif
}

extension RemindersSettingsView {
    /// Value of the row in Settings › General: the number of linked lists, or Off.
    static var summary: String {
        let count = RemindersLinks.load().count
        return count == 0 ? String(localized: "Desactivado") : count.formatted()
    }
}

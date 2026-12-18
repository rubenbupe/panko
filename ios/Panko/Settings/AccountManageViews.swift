import SwiftUI
import PankoKit

// Settings → Account, for a signed-in user: profile (name, units), password, signed-in devices, downloading the
// account's data and deleting the account.

/// Name and units when importing (`PATCH /v1/me`).
struct ProfileSettingsView: View {
    @Bindable private var account = AccountStore.shared
    @State private var name = AccountStore.shared.userName
    @State private var busy = false
    @State private var info: String?
    @State private var error: String?

    private var trimmed: String { name.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        Form {
            Section {
                TextField("Nombre", text: $name)
                    .textContentType(.name)
                    .submitLabel(.done)
                    .onSubmit(saveName)
                Button("Guardar nombre", action: saveName)
                    .disabled(trimmed.isEmpty || trimmed == account.userName || busy)
            } header: {
                Text("Nombre")
            } footer: {
                Text("Lo ven las personas de tus espacios compartidos.")
            }
            Section {
                Picker("Unidades al importar", selection: Binding(get: { account.units }, set: { saveUnits($0) })) {
                    Text("Métricas").tag("metric")
                    Text("Imperiales").tag("imperial")
                }
            } footer: {
                Text("Las recetas importadas se convierten a este sistema de medidas.")
            }
            if let info { Section { Label(info, systemImage: "checkmark.circle.fill").foregroundStyle(.tint) } }
            if let error { Section { Text(error).foregroundStyle(.red) } }
        }
        .navigationTitle("Perfil")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func saveName() {
        guard !trimmed.isEmpty, trimmed != account.userName else { return }
        run(String(localized: "Nombre guardado")) { try await account.updateProfile(name: trimmed) }
    }

    private func saveUnits(_ units: String) {
        guard units != account.units else { return }
        run(String(localized: "Unidades guardadas")) { try await account.updateProfile(units: units) }
    }

    private func run(_ done: String, _ body: @escaping () async throws -> Void) {
        busy = true
        info = nil
        error = nil
        Task {
            defer { busy = false }
            do {
                try await body()
                info = done
            } catch { self.error = error.localizedDescription }
        }
    }
}

/// Current password, new one twice. Changing it signs out the user's other devices.
struct ChangePasswordView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var current = ""
    @State private var new = ""
    @State private var repeated = ""
    @State private var busy = false
    @State private var error: String?
    @State private var done = false

    private var mismatch: Bool { !repeated.isEmpty && new != repeated }

    var body: some View {
        Form {
            Section {
                SecureField("Contraseña actual", text: $current).textContentType(.password)
            }
            Section {
                SecureField("Nueva contraseña", text: $new).textContentType(.newPassword)
                SecureField("Repítela", text: $repeated).textContentType(.newPassword)
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    if mismatch { Text("Las contraseñas no coinciden.").foregroundStyle(.red) }
                    if let error { Text(error).foregroundStyle(.red) }
                    Text("Al menos 10 caracteres. Al cambiarla se cierra la sesión en tus otros dispositivos.")
                }
            }
            Section {
                Button(action: submit) {
                    HStack {
                        Text("Guardar contraseña").fontWeight(.semibold)
                        Spacer()
                        if busy { ProgressView() }
                    }
                }
                .disabled(busy || current.isEmpty || new.count < 10 || new != repeated)
            }
        }
        .navigationTitle("Cambiar contraseña")
        .navigationBarTitleDisplayMode(.inline)
        .alert("Contraseña cambiada", isPresented: $done) {
            Button("OK", role: .cancel) { dismiss() }
        } message: {
            Text("Se ha cerrado la sesión en tus otros dispositivos.")
        }
    }

    private func submit() {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                try await AccountStore.shared.changePassword(current: current, new: new)
                done = true
            } catch { self.error = error.localizedDescription }
        }
    }
}

/// Signed-in devices (`GET /v1/me/devices`); signing one out stops its sync, its data stays on it.
struct DevicesView: View {
    @Bindable private var account = AccountStore.shared
    @State private var items: [JSONValue] = []
    @State private var loading = true
    @State private var error: String?
    @State private var revoking: JSONValue?

    var body: some View {
        Form {
            Section {
                if loading && items.isEmpty { ProgressView() }
                ForEach(items, id: \.self) { d in
                    HStack(spacing: 12) {
                        Image(systemName: symbol(d)).font(.title3).foregroundStyle(.secondary).frame(width: 28)
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(d["name"]?.string ?? String(localized: "Dispositivo"))
                                if d["current"]?.bool == true {
                                    Text("Este").font(.caption.weight(.semibold)).foregroundStyle(.tint)
                                }
                            }
                            Text(detail(d)).font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                        if d["current"]?.bool != true {
                            Button("Cerrar sesión", role: .destructive) { revoking = d }
                                .buttonStyle(.borderless)
                        }
                    }
                }
            } header: {
                Text("Dispositivos con tu sesión")
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    if let error { Text(error).foregroundStyle(.red) }
                    Text("Cerrar la sesión de uno detiene su sincronización; sus datos se quedan en él.")
                }
            }
        }
        .navigationTitle("Dispositivos")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        .confirmationDialog("¿Cerrar la sesión en «\(revoking?["name"]?.string ?? "")»?",
                            isPresented: Binding(get: { revoking != nil }, set: { if !$0 { revoking = nil } }),
                            titleVisibility: .visible) {
            Button("Cerrar sesión", role: .destructive) {
                if let revoking { revoke(revoking) }
                revoking = nil
            }
        }
    }

    private func symbol(_ d: JSONValue) -> String {
        switch d["platform"]?.string {
        case "ios": "iphone"
        case "android": "candybarphone"
        case "web": "globe"
        case "mcp": "link"
        default: "laptopcomputer"
        }
    }

    private func detail(_ d: JSONValue) -> String {
        var parts: [String] = []
        if let v = d["appVersion"]?.string, !v.isEmpty { parts.append(v) }
        if let ms = d["lastSeenAt"]?.number {
            let when = Date(timeIntervalSince1970: ms / 1000).formatted(.relative(presentation: .named))
            parts.append(String(localized: "activo \(when)", comment: "dispositivo visto por última vez hace X"))
        }
        return parts.joined(separator: " · ")
    }

    private func load() async {
        defer { loading = false }
        do {
            items = try await account.api?.devices() ?? []
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    private func revoke(_ d: JSONValue) {
        guard let id = d["id"]?.string else { return }
        Task {
            do {
                try await account.api?.revokeDevice(id)
                await load()
            } catch { self.error = error.localizedDescription }
        }
    }
}

/// "Download my data": the server writes the active space as a `.panko` archive and it's saved with the exporter.
struct DownloadAccountDataRow: View {
    @Bindable private var account = AccountStore.shared
    @State private var file: PankoFile?
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        Button(action: download) {
            HStack {
                Label("Descargar mis datos (.panko)", systemImage: "arrow.down.doc")
                Spacer()
                if busy { ProgressView() }
            }
        }
        .disabled(busy)
        .pankoFileExporter(document: $file, defaultFilename: PankoArchive.defaultName()) { error = $0.localizedDescription }
        .alert(error ?? "", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        }
    }

    private func download() {
        busy = true
        Task {
            defer { busy = false }
            do { file = PankoFile(data: try await account.exportData()) } catch { self.error = error.localizedDescription }
        }
    }
}

/// Deletes the account on the server. Strong confirmation: the password, then a final dialog.
struct DeleteAccountView: View {
    @Bindable private var account = AccountStore.shared
    @Environment(\.dismiss) private var dismiss
    @State private var password = ""
    @State private var confirm = false
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        Form {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Label("Se borrará todo, para siempre", systemImage: "exclamationmark.triangle.fill")
                        .font(.headline).foregroundStyle(.red)
                    Text("Se eliminan tu cuenta, tu espacio personal con sus recetas, plan y compra, y los espacios compartidos en los que no haya nadie más. Después podrás elegir si conservas una copia de tus recetas en este dispositivo. No se puede deshacer.")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                .padding(.vertical, 4)
            } footer: {
                Text("Si quieres conservar tus recetas, descarga antes tus datos en un archivo .panko.")
            }
            Section {
                DownloadAccountDataRow()
            }
            Section {
                SecureField("Contraseña", text: $password).textContentType(.password)
            } header: {
                Text("Confirma con tu contraseña")
            } footer: {
                if let error { Text(error).foregroundStyle(.red) }
            }
            Section {
                Button(role: .destructive) { confirm = true } label: {
                    HStack {
                        Text("Eliminar cuenta").fontWeight(.semibold)
                        Spacer()
                        if busy { ProgressView() }
                    }
                }
                .disabled(password.isEmpty || busy)
            }
        }
        .navigationTitle("Eliminar cuenta")
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("¿Eliminar tu cuenta \(account.email)?", isPresented: $confirm, titleVisibility: .visible) {
            Button("Eliminar cuenta y datos", role: .destructive, action: delete)
        } message: {
            Text("Esta acción no se puede deshacer.")
        }
    }

    private func delete() {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                try await account.deleteAccount(password: password)
                dismiss()
            } catch let e as PankoAPIError where e.code == "transfer_ownership_required" {
                error = String(localized: "Eres el único propietario de un espacio compartido con más personas. Nombra propietaria a otra persona o borra el espacio antes de eliminar tu cuenta.")
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

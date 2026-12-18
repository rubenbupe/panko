import SwiftUI
import PankoKit

// Settings → Account (AR §11.4): sign in, create account, verify email, recover password, spaces,
// invitations, MCP connections and sign out. The app never blocks: without an account everything works locally.

struct AccountSettingsView: View {
    @Bindable private var account = AccountStore.shared
    @Bindable private var sync = SyncEngine.shared
    @State private var confirmLogout = false
    @State private var message: String?

    var body: some View {
        Form {
            if account.isSignedIn {
                signedIn
            } else {
                SignInForm()
            }
        }
        .navigationTitle("Cuenta")
        .navigationBarTitleDisplayMode(.inline)
        .alert(message ?? "", isPresented: Binding(get: { message != nil }, set: { if !$0 { message = nil } })) {
            Button("OK", role: .cancel) {}
        }
        .task { if account.isSignedIn { await account.refreshMe(); await account.refreshSpaces(force: true) } }
    }

    @ViewBuilder private var signedIn: some View {
        Section {
            HStack(spacing: 12) {
                Image(systemName: "person.crop.circle.fill").font(.system(size: 40)).foregroundStyle(.tint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(account.userName).font(.headline)
                    Text(account.email).font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .padding(.vertical, 4)
            LabeledContent("Servidor", value: account.serverURL)
            NavigationLink { ProfileSettingsView() } label: { Label("Perfil", systemImage: "person.text.rectangle") }
            NavigationLink { ChangePasswordView() } label: { Label("Cambiar contraseña", systemImage: "key") }
            NavigationLink { DevicesView() } label: { Label("Dispositivos", systemImage: "laptopcomputer.and.iphone") }
        }
        if !account.emailVerified {
            VerifyEmailSection()
        }
        Section {
            ForEach(account.spaces) { space in
                NavigationLink {
                    SpaceDetailView(spaceID: space.id)
                } label: {
                    HStack {
                        Label(space.displayName, systemImage: space.isPersonal ? "person.fill" : "person.2.fill")
                        Spacer()
                        if space.id == account.activeSpace?.id {
                            Image(systemName: "checkmark").foregroundStyle(.tint)
                        }
                    }
                }
            }
            NavigationLink { NewSpaceView() } label: { Label("Nuevo espacio compartido", systemImage: "plus") }
        } header: {
            Text("Espacios")
        }
        Section {
            NavigationLink { SyncSettingsView() } label: {
                LabeledContent("Sincronización", value: SyncStatusText.short(sync.status, last: sync.lastSyncAt))
            }
            NavigationLink { ConnectionsView() } label: { Label("Conexiones (Claude y otros)", systemImage: "link") }
        }
        Section {
            DownloadAccountDataRow()
        } footer: {
            Text("El servidor prepara un archivo .panko con las recetas, carpetas, plan y compra del espacio activo, con sus fotos.")
        }
        Section {
            Button("Cerrar sesión", role: .destructive) { confirmLogout = true }
            NavigationLink { DeleteAccountView() } label: { Text("Eliminar cuenta").foregroundStyle(.red) }
        }
        .confirmationDialog("¿Conservar una copia de tus recetas en este dispositivo?", isPresented: $confirmLogout,
                            titleVisibility: .visible) {
            Button("Conservar mis recetas") { Task { await account.logout(keepCopy: true) } }
            Button("Borrar los datos de la cuenta", role: .destructive) { Task { await account.logout(keepCopy: false) } }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("Las recetas de tu espacio personal pueden quedarse en el móvil sin cuenta. Las de los espacios compartidos se quitan de este dispositivo.")
        }
    }
}

/// Sign-in / sign-up / recovery form.
struct SignInForm: View {
    var inviteToken: String? = nil
    var onDone: () -> Void = {}

    @Bindable private var account = AccountStore.shared
    @State private var mode: Mode = .login
    @State private var email = ""
    @State private var password = ""
    @State private var name = ""
    @State private var resetToken = ""
    @State private var busy = false
    @State private var error: String?
    @State private var info: String?
    @State private var openSignup = false
    @State private var showServer = false

    enum Mode { case login, register, forgot, reset }

    var body: some View {
        Group {
            Section {
                switch mode {
                case .login, .register:
                    if mode == .register {
                        TextField("Nombre", text: $name).textContentType(.name)
                    }
                    TextField("Correo", text: $email)
                        .textContentType(.username).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField("Contraseña", text: $password)
                        .textContentType(mode == .register ? .newPassword : .password)
                case .forgot:
                    TextField("Correo", text: $email)
                        .textContentType(.username).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                case .reset:
                    TextField("Enlace o código del correo", text: $resetToken)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField("Nueva contraseña", text: $password).textContentType(.newPassword)
                }
            } header: {
                Text(title)
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    if let error { Text(error).foregroundStyle(.red) }
                    if let info { Text(info) }
                    if mode == .login, inviteToken == nil {
                        Text("Sin cuenta, Panko funciona entero en este dispositivo. Con cuenta se sincroniza entre tus dispositivos, puedes compartir recetarios y usar la importación con IA si tu servidor la permite.")
                    }
                }
            }
            Section {
                Button(action: submit) {
                    HStack {
                        Text(actionTitle).fontWeight(.semibold)
                        Spacer()
                        if busy { ProgressView() }
                    }
                }
                .disabled(busy || !canSubmit)
                .accessibilityIdentifier("account.submit")
                switch mode {
                case .login:
                    if openSignup || inviteToken != nil {
                        Button("Crear cuenta") { switchTo(.register) }
                    }
                    Button("¿Has olvidado la contraseña?") { switchTo(.forgot) }
                case .register:
                    Button("Ya tengo cuenta") { switchTo(.login) }
                case .forgot:
                    Button("Ya tengo el enlace del correo") { switchTo(.reset) }
                    Button("Volver") { switchTo(.login) }
                case .reset:
                    Button("Volver") { switchTo(.login) }
                }
            }
            Section {
                DisclosureGroup("Servidor", isExpanded: $showServer) {
                    TextField("https://panko.midominio.com", text: $account.serverURL)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .onSubmit { Task { await loadMeta() } }
                }
            }
        }
        .task(id: account.serverURL) { await loadMeta() }
    }

    private var title: LocalizedStringKey {
        switch mode {
        case .login: "Iniciar sesión"
        case .register: "Crear cuenta"
        case .forgot: "Recuperar contraseña"
        case .reset: "Nueva contraseña"
        }
    }

    private var actionTitle: LocalizedStringKey {
        switch mode {
        case .login: "Entrar"
        case .register: "Crear cuenta"
        case .forgot: "Enviar enlace"
        case .reset: "Cambiar contraseña"
        }
    }

    private var canSubmit: Bool {
        switch mode {
        case .login: !email.isEmpty && !password.isEmpty
        case .register: !email.isEmpty && password.count >= 10 && !name.trimmingCharacters(in: .whitespaces).isEmpty
        case .forgot: !email.isEmpty
        case .reset: !resetToken.isEmpty && password.count >= 10
        }
    }

    private func switchTo(_ m: Mode) {
        mode = m
        error = nil
        info = nil
    }

    private func loadMeta() async {
        guard let meta = try? await account.meta() else { openSignup = false; return }
        openSignup = meta["openSignup"]?.bool == true
    }

    private func submit() {
        busy = true
        error = nil
        info = nil
        Task {
            defer { busy = false }
            do {
                switch mode {
                case .login:
                    try await account.login(email: email, password: password, fromInvite: inviteToken != nil)
                    onDone()
                case .register:
                    try await account.register(email: email, password: password, name: name, inviteToken: inviteToken)
                    onDone()
                case .forgot:
                    try await account.api?.forgotPassword(email: email)
                    info = String(localized: "Si el correo existe, te hemos enviado un enlace para elegir una contraseña nueva. Ábrelo o pega aquí el enlace.")
                    mode = .reset
                case .reset:
                    try await account.api?.resetPassword(token: Self.token(from: resetToken), password: password)
                    info = String(localized: "Contraseña cambiada. Ya puedes iniciar sesión.")
                    mode = .login
                }
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    /// Accepts the bare token or the full link (`…/reset-password?token=…`).
    static func token(from text: String) -> String {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if let c = URLComponents(string: t), let token = c.queryItems?.first(where: { $0.name == "token" })?.value { return token }
        return t
    }
}

struct VerifyEmailSection: View {
    @State private var code = ""
    @State private var info: String?
    @State private var busy = false

    var body: some View {
        Section {
            Button("Reenviar correo de verificación") {
                run { try await AccountStore.shared.api?.resendVerification(); info = String(localized: "Te hemos enviado el enlace de nuevo.") }
            }
            HStack {
                TextField("Enlace o código del correo", text: $code)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Verificar") {
                    run {
                        try await AccountStore.shared.api?.verifyEmail(token: SignInForm.token(from: code))
                        await AccountStore.shared.refreshMe()
                        info = String(localized: "Correo verificado.")
                    }
                }
                .disabled(code.isEmpty || busy)
            }
        } header: {
            Text("Verifica tu correo")
        } footer: {
            if let info { Text(info) } else { Text("Hasta verificarlo puede que no puedas invitar a otras personas ni usar la importación con IA.") }
        }
    }

    private func run(_ body: @escaping () async throws -> Void) {
        busy = true
        Task {
            defer { busy = false }
            do { try await body() } catch { info = error.localizedDescription }
        }
    }
}

enum SyncStatusText {
    static func short(_ status: SyncEngine.Status, last: Date?) -> String {
        switch status {
        case .syncing: String(localized: "Sincronizando…")
        case .offline: String(localized: "Sin conexión")
        case .failed: String(localized: "Error")
        case .idle: last == nil ? String(localized: "Pendiente", comment: "sincronización aún no hecha") : String(localized: "Al día", comment: "sincronización al día")
        }
    }
}

/// Active space picker (menu) for toolbars.
struct SpaceSwitcherMenu: View {
    @Bindable private var account = AccountStore.shared

    var body: some View {
        if account.isSignedIn, account.spaces.count > 1 {
            Menu {
                Picker("Espacio", selection: Binding(get: { account.activeSpace?.id ?? "" },
                                                     set: { account.activeSpaceID = $0 })) {
                    ForEach(account.spaces) { s in
                        Label(s.displayName, systemImage: s.isPersonal ? "person.fill" : "person.2.fill").tag(s.id)
                    }
                }
            } label: {
                NavDisc(systemImage: account.activeSpace?.isPersonal == false ? "person.2.fill" : "person.fill")
            }
            .tint(.primary)
            .accessibilityLabel("Espacio: \(account.activeSpace?.displayName ?? "")")
            .accessibilityIdentifier("spaceSwitcher")
        }
    }
}

struct NewSpaceView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        Form {
            Section {
                TextField("Recetario familiar", text: $name)
            } footer: {
                if let error { Text(error).foregroundStyle(.red) }
            }
            Button("Crear espacio") {
                busy = true
                Task {
                    defer { busy = false }
                    do {
                        if let space = try await AccountStore.shared.createSpace(name: name.trimmingCharacters(in: .whitespaces)) {
                            AccountStore.shared.activeSpaceID = space.id
                        }
                        dismiss()
                    } catch { self.error = error.localizedDescription }
                }
            }
            .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || busy)
        }
        .navigationTitle("Nuevo espacio")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// Space detail: use it, members, invitations, leave or delete.
struct SpaceDetailView: View {
    let spaceID: String
    @Environment(\.dismiss) private var dismiss
    @Bindable private var account = AccountStore.shared
    @State private var members: [JSONValue] = []
    @State private var invites: [JSONValue] = []
    @State private var newInvite: JSONValue?
    @State private var inviteRole = "editor"
    @State private var error: String?
    @State private var confirmLeave = false
    @State private var name = ""
    @State private var removing: JSONValue?

    private var space: SpaceInfo? { account.spaces.first { $0.id == spaceID } }
    /// The owner manages a shared space's members and name.
    private var manages: Bool { space.map { $0.isOwner && !$0.isPersonal } ?? false }

    var body: some View {
        Form {
            if let space {
                Section {
                    if space.id == account.activeSpace?.id {
                        Label("Espacio activo", systemImage: "checkmark.circle.fill").foregroundStyle(.tint)
                    } else {
                        Button { account.activeSpaceID = space.id } label: { Label("Usar este espacio", systemImage: "arrow.right.circle") }
                    }
                    LabeledContent("Tu rol", value: space.roleTitle)
                    LabeledContent("Miembros", value: "\(space.memberCount)")
                }
                if manages {
                    Section {
                        TextField("Nombre del espacio", text: $name)
                            .submitLabel(.done)
                            .onSubmit { rename(space) }
                        Button("Cambiar nombre") { rename(space) }
                            .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || name.trimmingCharacters(in: .whitespaces) == space.name)
                    } header: {
                        Text("Nombre del espacio")
                    }
                }
                if !members.isEmpty {
                    Section("Miembros") {
                        ForEach(members, id: \.self) { m in
                            memberRow(m, in: space)
                        }
                    }
                }
                if space.canInvite {
                    Section {
                        Picker("Permiso", selection: $inviteRole) {
                            Text("Puede editar").tag("editor")
                            Text("Solo lectura").tag("viewer")
                        }
                        Button { createInvite(space) } label: { Label("Crear enlace de invitación", systemImage: "link.badge.plus") }
                            .accessibilityIdentifier("space.createInvite")
                        if let newInvite {
                            let url = account.inviteURL(newInvite)
                            Text(url).font(.footnote.monospaced()).textSelection(.enabled)
                            ShareLink(item: url, subject: Text("Invitación a Panko"),
                                      message: Text("Te invito a «\(space.displayName)» en Panko")) {
                                Label("Compartir enlace", systemImage: "square.and.arrow.up")
                            }
                        }
                        ForEach(invites, id: \.self) { inv in
                            HStack {
                                VStack(alignment: .leading) {
                                    Text(AccountStore.roleTitle(inv["role"]?.string ?? ""))
                                    Text("Usos: \(inv["uses"]?.int ?? 0)/\(inv["maxUses"]?.int ?? 1) · caduca \(expiry(inv))")
                                        .font(.footnote).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button("Revocar", role: .destructive) { revoke(space, inv) }.buttonStyle(.borderless)
                            }
                        }
                    } header: {
                        Text("Invitar")
                    }
                }
                if !space.isPersonal {
                    Section {
                        Button(space.isOwner ? "Borrar espacio" : "Salir del espacio", role: .destructive) { confirmLeave = true }
                    }
                }
                if let error { Section { Text(error).foregroundStyle(.red) } }
            }
        }
        .navigationTitle(space?.displayName ?? String(localized: "Espacio"))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            name = space?.name ?? ""
            await load()
        }
        .confirmationDialog("¿Quitar a \(removing?["name"]?.string ?? "")?",
                            isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            titleVisibility: .visible) {
            Button("Quitar del espacio", role: .destructive) {
                if let removing, let space { remove(removing, from: space) }
                removing = nil
            }
        } message: {
            Text("Dejará de ver este espacio en todos sus dispositivos.")
        }
        .confirmationDialog(space?.isOwner == true ? "¿Borrar el espacio para todos?" : "¿Salir del espacio?",
                            isPresented: $confirmLeave, titleVisibility: .visible) {
            Button(space?.isOwner == true ? "Borrar" : "Salir", role: .destructive) {
                guard let space else { return }
                Task {
                    do {
                        if space.isOwner { try await account.delete(space) } else { try await account.leave(space) }
                        dismiss()
                    } catch { self.error = error.localizedDescription }
                }
            }
        } message: {
            Text("Sus recetas, plan y compra se quitarán de este dispositivo.")
        }
    }

    @ViewBuilder private func memberRow(_ m: JSONValue, in space: SpaceInfo) -> some View {
        let isMe = m["userId"]?.string == account.userID
        let role = m["role"]?.string ?? ""
        HStack {
            VStack(alignment: .leading) {
                Text(isMe ? String(localized: "\(m["name"]?.string ?? "") (tú)") : m["name"]?.string ?? "").font(.body)
                Text([m["email"]?.string, AccountStore.roleTitle(role)].compactMap { $0 }.joined(separator: " · "))
                    .font(.footnote).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            if manages, !isMe {
                Menu {
                    Picker("Rol", selection: Binding(get: { role }, set: { setRole(m, $0, in: space) })) {
                        Text("Propietario").tag("owner")
                        Text("Puede editar").tag("editor")
                        Text("Solo lectura").tag("viewer")
                    }
                    Section {
                        DestructiveMenuButton(String(localized: "Quitar del espacio"), systemImage: "person.badge.minus") { removing = m }
                    }
                } label: {
                    Image(systemName: "ellipsis.circle").font(.title3)
                }
                .tint(.primary)
                .accessibilityLabel("Opciones de \(m["name"]?.string ?? "")")
            }
        }
    }

    private func rename(_ space: SpaceInfo) {
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty, trimmed != space.name else { return }
        Task {
            do { try await account.rename(space, to: trimmed) } catch { self.error = error.localizedDescription }
        }
    }

    private func setRole(_ member: JSONValue, _ role: String, in space: SpaceInfo) {
        guard let userId = member["userId"]?.string, role != member["role"]?.string else { return }
        Task {
            do {
                try await account.api?.setRole(space.id, userId: userId, role: role)
                await load()
            } catch { self.error = error.localizedDescription }
        }
    }

    private func remove(_ member: JSONValue, from space: SpaceInfo) {
        guard let userId = member["userId"]?.string else { return }
        Task {
            do {
                try await account.api?.removeMember(space.id, userId: userId)
                await load()
                await account.refreshSpaces(force: true)
            } catch { self.error = error.localizedDescription }
        }
    }

    private func expiry(_ inv: JSONValue) -> String {
        guard let ms = inv["expiresAt"]?.number else { return "—" }
        return Date(timeIntervalSince1970: ms / 1000).formatted(date: .abbreviated, time: .omitted)
    }

    private func load() async {
        guard let api = account.api else { return }
        if let detail = try? await api.space(spaceID) { members = detail["members"]?.array ?? [] }
        if space?.canInvite == true { invites = (try? await api.invites(spaceID)) ?? [] }
    }

    private func createInvite(_ space: SpaceInfo) {
        Task {
            do {
                newInvite = try await account.api?.createInvite(space.id, role: inviteRole)
                await load()
            } catch { self.error = error.localizedDescription }
        }
    }

    private func revoke(_ space: SpaceInfo, _ inv: JSONValue) {
        guard let id = inv["id"]?.string else { return }
        Task {
            try? await account.api?.revokeInvite(space.id, inviteId: id)
            if newInvite?["id"]?.string == id { newInvite = nil }
            await load()
        }
    }
}

/// Invitation opened with `panko://invite/{token}` (or a pasted `/i/{token}` link).
struct InviteSheet: View {
    let token: String
    @Environment(\.dismiss) private var dismiss
    @Bindable private var account = AccountStore.shared
    @State private var preview: JSONValue?
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                if let preview {
                    Section {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(preview["spaceName"]?.string ?? "Panko").font(.title2.bold())
                            if let by = preview["invitedBy"]?.string { Text("\(by) te invita").foregroundStyle(.secondary) }
                            Text(AccountStore.roleTitle(preview["role"]?.string ?? "")).font(.footnote).foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 4)
                    }
                    if preview["valid"]?.bool == false {
                        Section { Text(reason(preview["reason"]?.string)).foregroundStyle(.red) }
                    } else if account.isSignedIn {
                        Section {
                            Button { accept() } label: {
                                HStack { Text("Unirme").fontWeight(.semibold); Spacer(); if busy { ProgressView() } }
                            }
                            .disabled(busy)
                            .accessibilityIdentifier("invite.accept")
                        } footer: {
                            Text("Entrarás como \(account.email).")
                        }
                    } else {
                        SignInForm(inviteToken: token) { accept() }
                    }
                } else if error == nil {
                    Section { ProgressView() }
                }
                if let error { Section { Text(error).foregroundStyle(.red) } }
            }
            .navigationTitle("Invitación")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Group { Button("Cerrar") { dismiss() } }.tint(.primary) } }
            .task { await load() }
        }
    }

    private func reason(_ r: String?) -> String {
        switch r {
        case "expired": String(localized: "Esta invitación ha caducado.")
        case "used_up": String(localized: "Esta invitación ya se ha usado.")
        case "revoked": String(localized: "Esta invitación se ha anulado.")
        default: String(localized: "Esta invitación ya no es válida.")
        }
    }

    private func load() async {
        do { preview = try await account.api?.invitePreview(token) } catch { self.error = error.localizedDescription }
    }

    private func accept() {
        busy = true
        Task {
            defer { busy = false }
            do {
                _ = try await account.acceptInvite(token)
                dismiss()
            } catch let e as PankoAPIError where e.code == "forbidden" || e.status == 404 {
                error = e.message
            } catch { self.error = error.localizedDescription }
        }
    }
}

/// After deleting the account, as when signing out: keep a copy of the personal recipes on this device or remove it.
struct DeletedAccountDialog: ViewModifier {
    @Bindable private var account = AccountStore.shared

    func body(content: Content) -> some View {
        content.alert("¿Conservar una copia de tus recetas en este dispositivo?",
                      isPresented: Binding(get: { account.pendingDeletionChoice }, set: { _ in })) {
            Button("Conservar mis recetas") { account.finishAccountDeletion(keepCopy: true) }
            Button("Borrar los datos de la cuenta", role: .destructive) { account.finishAccountDeletion(keepCopy: false) }
        } message: {
            Text("Las recetas de tu espacio personal pueden quedarse en el móvil sin cuenta. Las de los espacios compartidos se quitan de este dispositivo.")
        }
    }
}

/// "Where do you want to save the recipes on this device?" (AR §5.9).
struct AdoptionDialog: ViewModifier {
    @Bindable private var account = AccountStore.shared

    func body(content: Content) -> some View {
        content.confirmationDialog("¿Dónde quieres guardar tus recetas de este dispositivo?",
                                   isPresented: Binding(get: { account.pendingAdoption != nil },
                                                        set: { if !$0, account.pendingAdoption != nil { account.resolveAdoption(into: nil) } }),
                                   titleVisibility: .visible) {
            Button("En mis recetas (personal)") { account.resolveAdoption(into: account.personalSpaceID) }
            if let space = account.pendingAdoption {
                Button("En «\(space.name)»") { account.resolveAdoption(into: space.id) }
            }
        }
    }
}

/// MCP connections (OAuth grants): `GET/DELETE /v1/me/connections`.
struct ConnectionsView: View {
    @Bindable private var account = AccountStore.shared
    @State private var items: [JSONValue] = []
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        Form {
            if let url = account.capabilities["mcp"]?["url"]?.string, account.capabilities["mcp"]?["enabled"]?.bool != false {
                Section {
                    Text(url).font(.footnote.monospaced()).textSelection(.enabled)
                    ShareLink(item: url) { Label("Compartir dirección", systemImage: "square.and.arrow.up") }
                } header: {
                    Text("Conectar Claude u otro asistente")
                } footer: {
                    Text("Añade esta dirección como conector MCP personalizado en Claude. Te pedirá iniciar sesión y elegir a qué espacios puede acceder.")
                }
            }
            Section {
                if loading { ProgressView() }
                else if items.isEmpty { Text("Ninguna conexión").foregroundStyle(.secondary) }
                ForEach(items, id: \.self) { c in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(c["clientName"]?.string ?? String(localized: "Cliente", comment: "cliente MCP sin nombre")).font(.body)
                        Text(detail(c)).font(.footnote).foregroundStyle(.secondary)
                    }
                    .swipeActions {
                        Button("Revocar", role: .destructive) { revoke(c) }
                    }
                    .neutralContextMenu { Button("Revocar acceso", role: .destructive) { revoke(c) } }
                }
            } header: {
                Text("Conexiones activas")
            } footer: {
                if let error { Text(error).foregroundStyle(.red) }
            }
        }
        .navigationTitle("Conexiones")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
    }

    private func detail(_ c: JSONValue) -> String {
        var parts: [String] = []
        if let n = c["spaceIds"]?.array?.count { parts.append(String(localized: "\(n) espacios")) }
        if let ms = c["lastUsedAt"]?.number {
            let when = Date(timeIntervalSince1970: ms / 1000).formatted(.relative(presentation: .named))
            parts.append(String(localized: "usada \(when)", comment: "conexión MCP usada hace X"))
        } else if let ms = c["createdAt"]?.number {
            let since = Date(timeIntervalSince1970: ms / 1000).formatted(date: .abbreviated, time: .omitted)
            parts.append(String(localized: "desde \(since)", comment: "conexión MCP creada en fecha"))
        }
        return parts.joined(separator: " · ")
    }

    private func load() async {
        defer { loading = false }
        do { items = try await account.api?.connections() ?? [] } catch { self.error = error.localizedDescription }
    }

    private func revoke(_ c: JSONValue) {
        guard let id = c["id"]?.string else { return }
        Task {
            do {
                try await account.api?.revokeConnection(id)
                await load()
            } catch { self.error = error.localizedDescription }
        }
    }
}

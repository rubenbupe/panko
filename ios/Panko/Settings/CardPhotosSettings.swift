import SwiftUI
import PankoKit

/// Settings → Recipe cards (docs/ARCHITECTURE.md §4.6, §4.7): "Card photos", photo or cut-out dish.
struct CardPhotosPicker: View {
    private var account: AccountStore { .shared }
    @State private var error: String?

    var body: some View {
        Picker("Fotos de las tarjetas", selection: Binding(get: { account.cardPhotos }, set: save)) {
            Text("Foto").tag(Cutout.CardPhotos.full)
            Text("Plato recortado").tag(Cutout.CardPhotos.cutout)
        }
        .alert("No se pudo guardar", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(error ?? "")
        }
    }

    private func save(_ v: Cutout.CardPhotos) {
        Task {
            do {
                try await account.setCardPrefs(cardPhotos: v)
            } catch {
                self.error = error.localizedDescription
            }
            CutoutService.shared.prefsChanged()
        }
    }
}

/// Settings → Recipe cards, with Cut-out dish: how the dish is cut out. The AI methods are disabled, with the reason,
/// without an account or when the server doesn't offer them. Switching to one asks first when covers would go to the AI
/// as a batch: how many, the approximate cost and the month's images left.
struct CutoutMethodSection: View {
    @Bindable private var account = AccountStore.shared
    private var cutouts: CutoutService { .shared }
    @State private var ask: (method: Cutout.Method, items: [CutoutService.BatchItem])?
    @State private var busy = false
    @State private var error: String?
    @State private var sent: Int?

    var body: some View {
        Section {
            Picker("Cómo recortar", selection: Binding(get: { account.cutoutMethod }, set: choose)) {
                ForEach(Cutout.Method.allCases, id: \.self) { m in
                    Text(Self.title(m)).tag(m)
                        .disabled(m != .device && account.cutoutAI != .allowed && m != account.cutoutMethod)
                }
            }
        } footer: {
            VStack(alignment: .leading, spacing: 4) {
                Text("Cómo se separa el plato de la foto de portada.")
                if cutouts.deviceAvailable == false {
                    Text("Este dispositivo no puede recortar fotos por sí solo: muestra los recortes hechos en tus otros dispositivos y los de IA.")
                }
                if let reason = aiReason { Text(reason) }
            }
        }
        .alert(batchTitle, isPresented: Binding(get: { ask != nil }, set: { if !$0, !busy { ask = nil } })) {
            Button("Cancelar", role: .cancel) { ask = nil }
            Button("Recortar") { confirm() }.disabled(busy || over)
        } message: {
            Text(batchMessage)
        }
        .alert("No se pudo guardar", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(error ?? "")
        }
        .alert(sentTitle, isPresented: Binding(get: { sent != nil }, set: { if !$0 { sent = nil } })) {
            Button("OK", role: .cancel) {}
        }
    }

    static func title(_ m: Cutout.Method) -> LocalizedStringKey {
        switch m {
        case .device: "En el dispositivo"
        case .deviceAI: "Dispositivo y luego IA"
        case .ai: "IA"
        }
    }

    private var aiReason: String? {
        switch account.cutoutAI {
        case .allowed: nil
        case .signedOut: String(localized: "Los recortes con IA necesitan una cuenta.")
        case .notConfigured: String(localized: "Este servidor no ofrece recortes con IA.")
        case .aiDisabled: String(localized: "La IA no está activada en tu cuenta.")
        }
    }

    private func save(method: Cutout.Method) {
        Task {
            do {
                try await account.setCardPrefs(cutoutMethod: method)
            } catch {
                self.error = error.localizedDescription
            }
            cutouts.prefsChanged()
        }
    }

    private func choose(_ method: Cutout.Method) {
        guard method != account.cutoutMethod else { return }
        let items = method == .device ? [] : cutouts.planBatch(method)
        if items.isEmpty { save(method: method) } else { ask = (method, items) }
    }

    private func confirm() {
        guard let ask else { return }
        busy = true
        Task {
            do {
                let accepted = try await cutouts.submitBatch(ask.items)
                try await account.setCardPrefs(cutoutMethod: ask.method)
                cutouts.prefsChanged()
                sent = accepted
            } catch {
                self.error = error.localizedDescription
            }
            busy = false
            self.ask = nil
        }
    }

    // MARK: Batch confirmation text

    private var count: Int { ask?.items.count ?? 0 }
    private var quota: (remaining: Int, limit: Int)? {
        guard let q = account.cutoutCaps?["quota"], let limit = q["limit"]?.int, let remaining = q["remaining"]?.int else { return nil }
        return (remaining, limit)
    }
    private var over: Bool { quota.map { count > $0.remaining } ?? false }

    private var batchTitle: String {
        String(localized: "¿Recortar \(count) portadas con IA?", comment: "batch of AI cutouts; plural")
    }

    private var sentTitle: String {
        String(localized: "\(sent ?? 0) portadas enviadas a la IA", comment: "batch of AI cutouts sent; plural")
    }

    private var batchMessage: String {
        var lines = [String(localized: "Se envían juntas a menor precio y pueden tardar desde unos minutos hasta unas horas. Mientras, las tarjetas mantienen su foto.")]
        if let price = account.cutoutCaps?["batchPriceUsd"]?.number {
            let cost = (Double(count) * price).formatted(.currency(code: "USD").precision(.fractionLength(0...2)))
            lines.append(String(localized: "Coste aproximado: \(cost)"))
        }
        if let quota {
            lines.append(over
                ? String(localized: "No te quedan suficientes imágenes con IA este mes: \(quota.remaining) de \(quota.limit).")
                : String(localized: "Te quedan \(quota.remaining) de \(quota.limit) imágenes con IA este mes."))
        }
        return lines.joined(separator: "\n\n")
    }
}

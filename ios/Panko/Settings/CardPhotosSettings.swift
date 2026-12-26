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
/// without an account or when the server doesn't offer them. Switching to AI (or to device+ai where the device can't cut
/// out) asks first when covers would go to the AI as a batch (`CutoutBatchConfirmation`); device+ai on a device that can
/// is saved at once and only offers the covers the on-device pass rejects. Below the method, the covers an AI method
/// still leaves with their photo are offered again ("N covers without a cutout").
struct CutoutMethodSection: View {
    @Bindable private var account = AccountStore.shared
    private var cutouts: CutoutService { .shared }
    @State private var request: CutoutBatchRequest?
    @State private var error: String?

    var body: some View {
        Section {
            Picker("Cómo recortar", selection: Binding(get: { account.cutoutMethod }, set: choose)) {
                ForEach(Cutout.Method.allCases, id: \.self) { m in
                    Text(Self.title(m)).tag(m)
                        .disabled(m != .device && account.cutoutAI != .allowed && m != account.cutoutMethod)
                }
            }
            if account.cutoutMethod != .device, account.cutoutAI == .allowed, cutouts.aiLeft > 0 {
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(cutouts.aiLeft) portadas sin recortar", comment: "plural")
                    Text("Mantienen su foto: no quedaban imágenes con IA o el lote no se envió. Recórtalas con IA cuando quieras.")
                        .font(.footnote).foregroundStyle(.secondary)
                    Button("Recortar con IA") { offerLeft() }
                        .buttonStyle(.bordered)
                        .tint(.primary)
                        .buttonBorderShape(.capsule)
                        .controlSize(.small)
                        .padding(.top, 4)
                }
                .padding(.vertical, 2)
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
        .cutoutBatchConfirmation($request)
        #if DEBUG
        .task {
            // Screenshots and QA: -cutoutChoose <device|device+ai|ai> picks a method, -cutoutOfferLeft taps the
            // "Cut out with AI" row, as if tapped.
            if let m = LaunchArgs.value("-cutoutChoose").flatMap(Cutout.Method.init(rawValue:)) {
                try? await Task.sleep(for: .seconds(4))
                choose(m)
            } else if LaunchArgs.has("-cutoutOfferLeft") {
                try? await Task.sleep(for: .seconds(6))
                offerLeft()
            }
        }
        #endif
        .alert("No se pudo guardar", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(error ?? "")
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
        guard cutouts.batchesOnSwitch(method) else { return save(method: method) }
        Task {
            // The month's images left, fresh: the confirmation never offers more than that.
            await account.refreshCapabilities()
            let items = cutouts.planBatch(method)
            if items.isEmpty { save(method: method) } else { request = CutoutBatchRequest(items: items, method: method) }
        }
    }

    /// "Cut out with AI" for the covers the current method left: the same confirmation, without a method change.
    private func offerLeft() {
        Task {
            await account.refreshCapabilities()
            let items = cutouts.planBatch(account.cutoutMethod)
            if !items.isEmpty { request = CutoutBatchRequest(items: items) }
        }
    }
}

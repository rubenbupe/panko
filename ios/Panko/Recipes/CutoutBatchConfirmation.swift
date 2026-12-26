import SwiftUI
import PankoKit

/// A batch of covers to cut out with AI, waiting for the user's confirmation (docs/ARCHITECTURE.md §4.6).
struct CutoutBatchRequest: Identifiable {
    let id = UUID()
    let items: [CutoutService.BatchItem]
    /// The method the user is switching to; nil when the batch is offered for the current method (Settings row,
    /// library notice).
    var method: Cutout.Method?
}

/// The month's AI images and the batch price, from the server's capabilities.
@MainActor
enum CutoutBatchQuota {
    /// Images left this month and the limit; nil = no limit.
    static var quota: (remaining: Int, limit: Int)? {
        guard let q = AccountStore.shared.cutoutCaps?["quota"], let limit = q["limit"]?.int, let remaining = q["remaining"]?.int else { return nil }
        return (max(0, remaining), limit)
    }

    static func split(_ items: [CutoutService.BatchItem]) -> (send: [CutoutService.BatchItem], later: [CutoutService.BatchItem]) {
        Cutout.splitBatch(items, remaining: quota?.remaining)
    }

    /// Approximate cost of sending `count` covers in a batch; nil when the server sends no price.
    static func cost(_ count: Int) -> String? {
        guard count > 0, let price = AccountStore.shared.cutoutCaps?["batchPriceUsd"]?.number else { return nil }
        return (Double(count) * price).formatted(.currency(code: "USD").precision(.fractionLength(0...2)))
    }
}

/// The batch confirmation: how many covers, the month's AI images left and the approximate cost. More covers than
/// images left: only the first `remaining` go (`Cutout.splitBatch`: most recently viewed first) and the rest keep their
/// photo; none left: nothing can be sent, but a method change can still be saved. A method change is saved before the
/// batch is sent, so a batch the server refuses never loses it; Cancel keeps the previous method.
struct CutoutBatchConfirmation: ViewModifier {
    @Binding var request: CutoutBatchRequest?
    @State private var error: String?
    @State private var saveError: String?
    @State private var sent: Int?

    func body(content: Content) -> some View {
        content
            .alert(title, isPresented: Binding(get: { request != nil }, set: { if !$0 { request = nil } }), presenting: request) { req in
                let send = CutoutBatchQuota.split(req.items).send
                Button("Cancelar", role: .cancel) {}
                if !send.isEmpty {
                    Button(send.count < req.items.count ? String(localized: "Recortar \(send.count)") : String(localized: "Recortar")) {
                        run(req, send: send)
                    }
                } else if req.method != nil {
                    Button("Cambiar método") { run(req, send: []) }
                }
            } message: { req in
                Text(message(req))
            }
            #if DEBUG
            .onChange(of: request?.id) { _, id in
                // QA: -cutoutAutoConfirm <seconds> taps the main button of the confirmation after that long.
                guard id != nil, let secs = LaunchArgs.value("-cutoutAutoConfirm").flatMap(Double.init) else { return }
                Task {
                    try? await Task.sleep(for: .seconds(secs))
                    guard let req = request, req.id == id else { return }
                    let send = CutoutBatchQuota.split(req.items).send
                    request = nil
                    if !send.isEmpty || req.method != nil { run(req, send: send) }
                }
            }
            #endif
            .alert("No se pudo guardar", isPresented: Binding(get: { saveError != nil }, set: { if !$0 { saveError = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(saveError ?? "")
            }
            .alert("No se pudieron enviar las portadas a la IA", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(error ?? "")
            }
            .alert(sentTitle, isPresented: Binding(get: { sent != nil }, set: { if !$0 { sent = nil } })) {
                Button("OK", role: .cancel) {}
            }
    }

    private var title: String {
        String(localized: "¿Recortar \(request?.items.count ?? 0) portadas con IA?", comment: "batch of AI cutouts; plural")
    }

    private var sentTitle: String {
        String(localized: "\(sent ?? 0) portadas enviadas a la IA", comment: "batch of AI cutouts sent; plural")
    }

    private func message(_ req: CutoutBatchRequest) -> String {
        let count = req.items.count
        let send = CutoutBatchQuota.split(req.items).send.count
        var lines = [String(localized: "Se envían juntas a menor precio y pueden tardar desde unos minutos hasta unas horas. Mientras, las tarjetas mantienen su foto.")]
        if let q = CutoutBatchQuota.quota {
            if q.remaining == 0 {
                lines.append(String(localized: "Este mes no te quedan imágenes con IA (límite \(q.limit)). Las portadas mantienen su foto; podrás recortarlas con IA el mes que viene o cuando se amplíe el límite."))
            } else if send < count {
                lines.append(String(localized: "Este mes solo te quedan \(q.remaining) imágenes con IA (límite \(q.limit)): se enviarán \(send) de \(count) portadas, empezando por las recetas que abriste más recientemente. El resto mantiene su foto; puedes enviarlas más adelante desde Tarjetas de recetas, el mes que viene o cuando se amplíe el límite.", comment: "plural on the first number"))
            } else {
                lines.append(String(localized: "Te quedan \(q.remaining) imágenes con IA este mes (límite \(q.limit)).", comment: "plural on the first number"))
            }
        }
        if let cost = CutoutBatchQuota.cost(send) { lines.append(String(localized: "Coste aproximado: \(cost)")) }
        return lines.joined(separator: "\n\n")
    }

    private func run(_ req: CutoutBatchRequest, send: [CutoutService.BatchItem]) {
        let account = AccountStore.shared, service = CutoutService.shared
        Task {
            if let method = req.method {
                do {
                    try await account.setCardPrefs(cutoutMethod: method)
                } catch {
                    saveError = error.localizedDescription
                    service.prefsChanged()
                    return
                }
                service.prefsChanged()
            }
            guard !send.isEmpty else { return }
            do {
                sent = try await service.submitBatch(send)
            } catch {
                // The method stays saved: the covers keep their photo and are offered again.
                self.error = error.localizedDescription
            }
            await account.refreshCapabilities()
        }
    }
}

extension View {
    func cutoutBatchConfirmation(_ request: Binding<CutoutBatchRequest?>) -> some View {
        modifier(CutoutBatchConfirmation(request: request))
    }
}

/// Library notice (device+ai): the on-device pass is done and left covers it couldn't cut out. Offers them to the AI
/// as one batch, with the approximate cost; never sent on its own. Dismissed, it comes back when the count changes.
/// The host shows the confirmation (`cutoutBatchConfirmation`), so its result outlives the notice.
struct CutoutAIOfferNotice: View {
    @Binding var request: CutoutBatchRequest?
    @AppStorage("cutouts.aiOfferDismissed") private var dismissed = 0

    var body: some View {
        let account = AccountStore.shared
        let n = CutoutService.shared.aiLeft
        if n > 0, n != dismissed, account.cardPhotos == .cutout, account.cutoutMethod == .deviceAI, account.cutoutAI == .allowed {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "wand.and.stars")
                    .font(.title3)
                    .foregroundStyle(Color.brand)
                VStack(alignment: .leading, spacing: 8) {
                    Text("\(n) fotos no se han podido recortar en este dispositivo. ¿Recortarlas con IA?", comment: "plural")
                        .font(.subheadline.weight(.semibold))
                        .fixedSize(horizontal: false, vertical: true)
                    if let cost = CutoutBatchQuota.cost(min(n, CutoutBatchQuota.quota?.remaining ?? n)) {
                        Text("Coste aproximado: \(cost)").font(.footnote).foregroundStyle(.secondary)
                    }
                    Button("Recortar con IA") { open() }
                        .accentProminentButton()
                        .controlSize(.small)
                        .buttonBorderShape(.capsule)
                }
                Spacer(minLength: 0)
                Button { dismissed = n } label: {
                    Image(systemName: "xmark").font(.footnote.weight(.semibold)).foregroundStyle(.secondary).padding(4)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Cerrar")
            }
            .padding(14)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            #if DEBUG
            .task {
                // QA: -cutoutOpenNotice taps the notice's button.
                guard LaunchArgs.has("-cutoutOpenNotice") else { return }
                try? await Task.sleep(for: .seconds(2))
                open()
            }
            #endif
        }
    }

    private func open() {
        Task {
            await AccountStore.shared.refreshCapabilities()
            let items = CutoutService.shared.planBatch(.deviceAI)
            if !items.isEmpty { request = CutoutBatchRequest(items: items) }
        }
    }
}

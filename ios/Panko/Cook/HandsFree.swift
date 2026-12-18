import SwiftUI
import AVFoundation
import Vision
import ARKit
import PankoKit

/// Cook mode hands-free mode (More → Hands-free mode). Stored in `Prefs.handsFreeMode`.
enum HandsFreeMode: String, CaseIterable, Identifiable {
    case off, face, hand
    var id: String { rawValue }
    var title: String {
        switch self {
        case .off: String(localized: "Desactivado")
        case .face: String(localized: "Control facial")
        case .hand: String(localized: "Control con la mano")
        }
    }
    var shortTitle: String {
        switch self {
        case .off: ""
        case .face: String(localized: "cara", comment: "Nombre corto del control facial (manos libres)")
        case .hand: String(localized: "mano", comment: "Nombre corto del control con la mano (manos libres)")
        }
    }
    var systemImage: String {
        switch self {
        case .off: "hand.raised.slash"
        case .face: "face.smiling"
        case .hand: "hand.thumbsup"
        }
    }
    /// How it's used (subtitle in the menu and in the pill).
    var subtitle: String? {
        switch self {
        case .off: nil
        case .face: String(localized: "Guiña el ojo derecho para avanzar, el izquierdo para retroceder; abre la boca para ver los ingredientes")
        case .hand: String(localized: "Apunta 👉 o 👈 para pasar de paso, 👍 para los ingredientes y ✋ para el temporizador")
        }
    }
}

/// Hands-free mode controller: requests camera permission, starts/stops capture and delivers recognized
/// commands on the main thread. The camera is only active while cook mode is visible and in the foreground.
@MainActor
@Observable
final class HandsFreeController {
    enum Status: Equatable { case idle, running, unavailable, denied }

    private(set) var status: Status = .idle
    private(set) var mode: HandsFreeMode = .off
    /// Increases with each recognized gesture (for the indicator pulse and haptics).
    private(set) var pulse = 0
    /// The face / hand is visible right now.
    private(set) var tracking = false
    /// Live face-control levels (closure of each eye over its rest level and mouth openness), only
    /// while `showsLevels` (help open); this way cook mode doesn't redraw on every frame.
    private(set) var levels: FaceLevels?
    @ObservationIgnored var showsLevels = false {
        didSet { if !showsLevels { levels = nil } }
    }

    @ObservationIgnored var onCommand: ((HandsFreeCommand) -> Void)?
    @ObservationIgnored private var engine: HandsFreeEngine?

    /// There's a front camera (not in the simulator).
    static var isSupported: Bool {
        ARFaceTrackingConfiguration.isSupported
            || AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front) != nil
    }

    var isActive: Bool { status == .running }

    func run(_ mode: HandsFreeMode) async {
        stop()
        self.mode = mode
        guard mode != .off else { status = .idle; return }
        guard Self.isSupported else { status = .unavailable; return }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: break
        case .notDetermined:
            guard await AVCaptureDevice.requestAccess(for: .video) else { status = .denied; return }
        default:
            status = .denied
            return
        }
        guard self.mode == mode else { return } // It changed while permission was being requested.
        let emit: (HandsFreeEvent) -> Void = { [weak self] event in
            Task { @MainActor in self?.handle(event) }
        }
        // Face control: ARKit (TrueDepth camera) if available; otherwise, Vision on the regular front camera.
        let engine: HandsFreeEngine = mode == .face && ARFaceTrackingConfiguration.isSupported
            ? ARWinkEngine(emit: emit)
            : CameraGestureEngine(mode: mode, orientation: Self.visionOrientation(), emit: emit)
        guard engine.configure() else { status = .unavailable; return }
        self.engine = engine
        engine.start()
        status = .running
    }

    func stop() {
        engine?.stop()
        engine = nil
        tracking = false
        if status == .running { status = .idle }
    }

    /// Updates the orientation (iPad in landscape).
    func setSensitivity(_ value: Double) {
        engine?.setSensitivity(value)
    }

    func refreshOrientation() {
        engine?.setOrientation(Self.visionOrientation())
    }

    private func handle(_ event: HandsFreeEvent) {
        guard engine != nil else { return }
        switch event {
        case .tracking(let value):
            tracking = value
            if !value, showsLevels { levels = nil }
        case .levels(let value):
            if showsLevels { levels = value }
        case .command(let command):
            pulse += 1
            onCommand?(command)
        }
    }

    /// EXIF orientation of the front camera according to the interface orientation (mirrored image, "like a selfie":
    /// normalized x grows toward the user's right).
    private static func visionOrientation() -> CGImagePropertyOrientation {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        switch scene?.interfaceOrientation ?? .portrait {
        case .portraitUpsideDown: return .rightMirrored
        case .landscapeLeft: return .downMirrored
        case .landscapeRight: return .upMirrored
        default: return .leftMirrored
        }
    }
}

struct FaceLevels: Equatable {
    var left: Double
    var right: Double
    var mouth: Double
    /// Wink threshold with the current sensitivity (for the meter mark).
    var winkThreshold: Double
}

private enum HandsFreeEvent { case command(HandsFreeCommand), tracking(Bool), levels(FaceLevels) }

private var savedSensitivity: Double {
    let v = UserDefaults.standard.double(forKey: Prefs.handsFreeSensitivity)
    return v > 0 ? v : 1.2
}

/// Gesture recognition engine: configured, started and stopped from the main thread.
private protocol HandsFreeEngine: AnyObject {
    func configure() -> Bool
    func start()
    func stop()
    func setOrientation(_ value: CGImagePropertyOrientation)
    func setSensitivity(_ value: Double)
}

/// Face control with **ARKit** (TrueDepth camera: iPhone X and later, iPad Pro with Face ID). Reads the
/// `eyeBlinkLeft` / `eyeBlinkRight` coefficients from the `ARFaceAnchor` and passes them to `WinkGestureDetector`.
/// Runs a view-less `ARSession` (no `ARSCNView` needed), without light estimation and with the video format
/// with the fewest frames per second, only while cook mode is visible; paused when closed or when going to
/// the background. Its callbacks arrive on `queue`, the only queue that touches the detector.
///
/// Eye side: ARKit coefficients are named from the face's anatomy, not from the image
/// (Apple: the `ARFaceAnchor` coordinate system has positive x toward the face's own left, and
/// `eyeBlinkLeft` is the closure of the face's left eye). That is, `eyeBlinkLeft` is the **user's**
/// left eye even though in the (mirrored) front camera preview it also appears on their
/// left and on the unmirrored image on the right. If on some device it turned out reversed, just change
/// `blendShapesAreUserSided`.
private final class ARWinkEngine: NSObject, HandsFreeEngine, ARSessionDelegate, @unchecked Sendable {
    /// Tested on an iPhone 16 Pro Max: with `true` winks came out inverted, so the coefficients
    /// arrive in the image's direction and must be swapped.
    private static let blendShapesAreUserSided = false

    private let emit: (HandsFreeEvent) -> Void
    private let session = ARSession()
    private let queue = DispatchQueue(label: "panko.handsfree.arkit", qos: .userInitiated)
    private var wink = WinkGestureDetector(sensitivity: savedSensitivity)
    private var mouth = MouthOpenDetector()
    private var lastTracking: Bool?
    private var lastLevels: TimeInterval = 0

    init(emit: @escaping (HandsFreeEvent) -> Void) {
        self.emit = emit
    }

    func configure() -> Bool {
        guard ARFaceTrackingConfiguration.isSupported else { return false }
        session.delegate = self
        session.delegateQueue = queue
        return true
    }

    func start() {
        let configuration = ARFaceTrackingConfiguration()
        configuration.maximumNumberOfTrackedFaces = 1
        configuration.isLightEstimationEnabled = false
        configuration.providesAudioData = false
        // The format with the fewest fps (and lower resolution): enough for winks and uses less battery.
        if let format = ARFaceTrackingConfiguration.supportedVideoFormats.min(by: {
            ($0.framesPerSecond, $0.imageResolution.width) < ($1.framesPerSecond, $1.imageResolution.width)
        }) {
            configuration.videoFormat = format
        }
        let sensitivity = savedSensitivity
        queue.async { self.wink = WinkGestureDetector(sensitivity: sensitivity); self.mouth.reset() }
        AudioMixing.keepOthersPlaying()
        session.run(configuration, options: [.resetTracking, .removeExistingAnchors])
        AudioMixing.reassertAfterCameraStart()
    }

    func stop() {
        session.pause()
        queue.async { self.update(face: nil) }
    }

    func setOrientation(_ value: CGImagePropertyOrientation) {} // ARKit already provides the face's eyes.

    func setSensitivity(_ value: Double) {
        queue.async { self.wink = WinkGestureDetector(sensitivity: value) }
    }

    func session(_ session: ARSession, didUpdate anchors: [ARAnchor]) {
        guard let face = anchors.lazy.compactMap({ $0 as? ARFaceAnchor }).first else { return }
        update(face: face.isTracked ? face : nil)
    }

    func session(_ session: ARSession, didRemove anchors: [ARAnchor]) {
        if anchors.contains(where: { $0 is ARFaceAnchor }) { update(face: nil) }
    }

    func sessionWasInterrupted(_ session: ARSession) {
        queue.async { self.update(face: nil) }
    }

    private func update(face: ARFaceAnchor?) {
        let time = ProcessInfo.processInfo.systemUptime
        var command: HandsFreeCommand?
        if let face {
            let blinkLeft = face.blendShapes[.eyeBlinkLeft]?.doubleValue
            let blinkRight = face.blendShapes[.eyeBlinkRight]?.doubleValue
            let (left, right) = Self.blendShapesAreUserSided ? (blinkLeft, blinkRight) : (blinkRight, blinkLeft)
            command = wink.feed(left: left, right: right, at: time)
            let jawOpen = face.blendShapes[.jawOpen]?.doubleValue
            let jaw = mouth.feed(open: jawOpen, at: time)
            command = command ?? jaw
            if let left, let right, time - lastLevels > 0.08 {
                lastLevels = time
                let rel = wink.relative(left: left, right: right)
                emit(.levels(FaceLevels(left: rel.left, right: rel.right, mouth: jawOpen ?? 0,
                                        winkThreshold: wink.closeDelta)))
            }
        } else {
            command = wink.feed(left: nil, right: nil, at: time)
            _ = mouth.feed(open: nil, at: time)
        }
        let seen = face != nil
        if seen != lastTracking {
            lastTracking = seen
            emit(.tracking(seen))
        }
        if let command { emit(.command(command)) }
    }
}

/// Front camera capture (640×480, ~15 fps) and Vision analysis on its own queue: hand control
/// and, on devices without TrueDepth, wink face control using the eye landmarks.
/// All its mutable state is touched only from `queue`.
private final class CameraGestureEngine: NSObject, HandsFreeEngine, AVCaptureVideoDataOutputSampleBufferDelegate,
                                         @unchecked Sendable {
    private let mode: HandsFreeMode
    private let emit: (HandsFreeEvent) -> Void
    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "panko.handsfree", qos: .userInitiated)
    private var orientation: CGImagePropertyOrientation
    private var wink = WinkGestureDetector(sensitivity: savedSensitivity)
    private var leftEye = EyeOpennessEstimator()
    private var rightEye = EyeOpennessEstimator()
    private var mouth = MouthOpenDetector()
    private var hand = HandPoseGestureDetector()
    private var lastTracking: Bool?
    private lazy var faceRequest = VNDetectFaceLandmarksRequest()
    private lazy var handRequest: VNDetectHumanHandPoseRequest = {
        let r = VNDetectHumanHandPoseRequest()
        r.maximumHandCount = 1
        return r
    }()

    init(mode: HandsFreeMode, orientation: CGImagePropertyOrientation, emit: @escaping (HandsFreeEvent) -> Void) {
        self.mode = mode
        self.orientation = orientation
        self.emit = emit
    }

    func configure() -> Bool {
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front),
              let input = try? AVCaptureDeviceInput(device: device) else { return false }
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        // Video only: don't let the capture session take over the audio session (it would stop the user's music).
        session.automaticallyConfiguresApplicationAudioSession = false
        if session.canSetSessionPreset(.vga640x480) { session.sessionPreset = .vga640x480 }
        guard session.canAddInput(input) else { return false }
        session.addInput(input)
        let output = AVCaptureVideoDataOutput()
        output.alwaysDiscardsLateVideoFrames = true
        output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange]
        output.setSampleBufferDelegate(self, queue: queue)
        guard session.canAddOutput(output) else { return false }
        session.addOutput(output)
        // ~15 fps: enough for gestures and uses less battery.
        if (try? device.lockForConfiguration()) != nil {
            let duration = CMTime(value: 1, timescale: 15)
            if device.activeFormat.videoSupportedFrameRateRanges.contains(where: { $0.minFrameDuration <= duration && duration <= $0.maxFrameDuration }) {
                device.activeVideoMinFrameDuration = duration
                device.activeVideoMaxFrameDuration = duration
            }
            device.unlockForConfiguration()
        }
        return true
    }

    func start() {
        AudioMixing.keepOthersPlaying()
        queue.async { [session] in session.startRunning() }
        AudioMixing.reassertAfterCameraStart()
    }

    func stop() {
        queue.async { [session] in session.stopRunning() }
    }

    func setOrientation(_ value: CGImagePropertyOrientation) {
        queue.async { self.orientation = value }
    }

    func setSensitivity(_ value: Double) {
        queue.async { self.wink = WinkGestureDetector(sensitivity: value) }
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let time = CMSampleBufferGetPresentationTimeStamp(sampleBuffer).seconds
        let handler = VNImageRequestHandler(cvPixelBuffer: pixels, orientation: orientation, options: [:])
        var command: HandsFreeCommand?
        var seen = false
        switch mode {
        case .off:
            return
        case .face:
            try? handler.perform([faceRequest])
            let face = faceRequest.results?.max { $0.boundingBox.width < $1.boundingBox.width }
            let size = Self.orientedSize(pixels, orientation)
            if let face, let eyes = Self.eyeAspectRatios(face, imageSize: size) {
                seen = true
                command = wink.feed(left: leftEye.closure(aspectRatio: eyes.left),
                                    right: rightEye.closure(aspectRatio: eyes.right), at: time)
                let lips = Self.innerLipsAspectRatio(face, imageSize: size)
                let jaw = mouth.feed(open: lips.map(MouthOpenDetector.openness(innerLipsAspectRatio:)), at: time)
                command = command ?? jaw
            } else {
                command = wink.feed(left: nil, right: nil, at: time)
                _ = mouth.feed(open: nil, at: time)
            }
        case .hand:
            try? handler.perform([handRequest])
            if let observation = handRequest.results?.first,
               let joints = Self.joints(observation, imageSize: Self.orientedSize(pixels, orientation)) {
                seen = true
                command = hand.feed(HandPoseClassifier.classify(joints), at: time)
            } else {
                command = hand.feed(nil, at: time)
            }
        }
        if seen != lastTracking {
            lastTracking = seen
            emit(.tracking(seen))
        }
        if let command { emit(.command(command)) }
    }

    /// Size of the already-oriented image (the one Vision sees).
    private static func orientedSize(_ pixels: CVPixelBuffer, _ orientation: CGImagePropertyOrientation) -> CGSize {
        let w = CGFloat(CVPixelBufferGetWidth(pixels)), h = CGFloat(CVPixelBufferGetHeight(pixels))
        switch orientation {
        case .left, .leftMirrored, .right, .rightMirrored: return CGSize(width: h, height: w)
        default: return CGSize(width: w, height: h)
        }
    }

    /// Aspect ratio of the **user's** left and right eyes. Vision's contours are converted to
    /// pixels (isotropic scale) and each eye is identified by its position: the image is mirrored ("like a
    /// selfie"), so the eye with the smaller x is the user's left. This way it doesn't depend on how Vision names
    /// the eyes with mirrored images.
    private static func eyeAspectRatios(_ face: VNFaceObservation, imageSize: CGSize) -> (left: Double, right: Double)? {
        guard let landmarks = face.landmarks, let a = landmarks.leftEye, let b = landmarks.rightEye else { return nil }
        let box = face.boundingBox
        func points(_ region: VNFaceLandmarkRegion2D) -> [(x: Double, y: Double)] {
            region.normalizedPoints.map {
                (Double((box.minX + $0.x * box.width) * imageSize.width),
                 Double((box.minY + $0.y * box.height) * imageSize.height))
            }
        }
        let pa = points(a), pb = points(b)
        guard let ra = EyeOpennessEstimator.aspectRatio(of: pa), let rb = EyeOpennessEstimator.aspectRatio(of: pb)
        else { return nil }
        func centerX(_ p: [(x: Double, y: Double)]) -> Double { p.map(\.x).reduce(0, +) / Double(p.count) }
        return centerX(pa) <= centerX(pb) ? (ra, rb) : (rb, ra)
    }

    private static func innerLipsAspectRatio(_ face: VNFaceObservation, imageSize: CGSize) -> Double? {
        guard let lips = face.landmarks?.innerLips else { return nil }
        let box = face.boundingBox
        let points = lips.normalizedPoints.map {
            (x: Double((box.minX + $0.x * box.width) * imageSize.width),
             y: Double((box.minY + $0.y * box.height) * imageSize.height))
        }
        return EyeOpennessEstimator.aspectRatio(of: points)
    }

    /// Hand joints in pixels of the oriented image (isotropic scale, so angles are valid).
    /// The image is mirrored, so x grows toward the user's right, as `HandPoseClassifier` expects.
    private static func joints(_ o: VNHumanHandPoseObservation, imageSize: CGSize) -> HandJoints? {
        guard let points = try? o.recognizedPoints(.all) else { return nil }
        func p(_ j: VNHumanHandPoseObservation.JointName) -> HandJoints.Point? {
            guard let r = points[j], r.confidence > 0.3 else { return nil }
            return (Double(r.location.x * imageSize.width), Double(r.location.y * imageSize.height))
        }
        guard p(.wrist) != nil else { return nil }
        return HandJoints(wrist: p(.wrist),
                          thumbTip: p(.thumbTip), thumbIP: p(.thumbIP), thumbMP: p(.thumbMP),
                          indexTip: p(.indexTip), indexPIP: p(.indexPIP), indexMCP: p(.indexMCP),
                          middleTip: p(.middleTip), middlePIP: p(.middlePIP), middleMCP: p(.middleMCP),
                          ringTip: p(.ringTip), ringPIP: p(.ringPIP),
                          littleTip: p(.littleTip), littlePIP: p(.littlePIP))
    }
}

// MARK: - UI

/// Button pulse when hands-free mode triggers it: a bounce and an accent ring that expands and
/// fades. `trigger` increases with each command.
struct HandsFreePulseModifier<S: Shape>: ViewModifier {
    let trigger: Int
    let shape: S
    let scale: CGFloat

    func body(content: Content) -> some View {
        content
            .keyframeAnimator(initialValue: 1.0, trigger: trigger) { view, value in
                view.scaleEffect(value)
            } keyframes: { _ in
                SpringKeyframe(scale, duration: 0.12, spring: .snappy)
                SpringKeyframe(1.0, duration: 0.4, spring: .bouncy)
            }
            .overlay {
                shape
                    .stroke(Color.accentColor, lineWidth: 3)
                    .keyframeAnimator(initialValue: 1.0, trigger: trigger) { ring, progress in
                        ring
                            .scaleEffect(1 + 0.45 * progress)
                            .opacity(progress < 1 ? 0.9 * (1 - progress) : 0)
                    } keyframes: { _ in
                        MoveKeyframe(0)
                        LinearKeyframe(1, duration: 0.55, timingCurve: .easeOut)
                    }
                    .allowsHitTesting(false)
            }
    }
}

extension View {
    func handsFreePulse(_ trigger: Int, scale: CGFloat = 1.18) -> some View {
        modifier(HandsFreePulseModifier(trigger: trigger, shape: Circle(), scale: scale))
    }

    func handsFreePulse<S: Shape>(_ trigger: Int, shape: S, scale: CGFloat = 1.12) -> some View {
        modifier(HandsFreePulseModifier(trigger: trigger, shape: shape, scale: scale))
    }
}

/// Hands-free mode help.
struct HandsFreeHelpSheet: View {
    var controller: HandsFreeController?
    @Environment(\.dismiss) private var dismiss
    @AppStorage(Prefs.handsFreeSensitivity) private var sensitivity = 1.2

    var body: some View {
        NavigationStack {
            List {
                if let controller, controller.mode == .face, controller.isActive {
                    Section {
                        FaceLevelsMeter(levels: controller.levels)
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Sensibilidad").font(.subheadline.weight(.semibold))
                            Slider(value: $sensitivity, in: 0.6...2.2) {
                                Text("Sensibilidad")
                            } minimumValueLabel: {
                                Text("Marcado").font(.caption)
                            } maximumValueLabel: {
                                Text("Sutil").font(.caption)
                            }
                        }
                        .padding(.vertical, 4)
                    } header: {
                        Text("Prueba tus gestos")
                    } footer: {
                        Text("Guiña y mira cómo sube la barra de ese ojo: cuando pasa la marca, cuenta. Si se activa sola, baja la sensibilidad.")
                    }
                    .onAppear { controller.showsLevels = true }
                    .onDisappear { controller.showsLevels = false }
                    .onChange(of: sensitivity) { _, value in controller.setSensitivity(value) }
                }
                Section {
                    Text("Pasa los pasos sin tocar la pantalla, con las manos sucias o mojadas. Elige el modo en Más → Modo manos libres. La cámara frontal solo se usa mientras el modo cocina está abierto, y las imágenes se analizan en el dispositivo: no se graban ni se envían.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                Section {
                    row("arrow.right.circle", "Guiña el ojo derecho", "Siguiente paso. Cierra solo ese ojo un instante (menos de un segundo) y vuelve a abrirlo.")
                    row("arrow.left.circle", "Guiña el ojo izquierdo", "Paso anterior.")
                    row("mouth", "Abre mucho la boca", "Abre o colapsa los ingredientes. Mantenla abierta un momento; hablar no cuenta.")
                    row("eye", "Parpadear no cuenta", "Los parpadeos normales (los dos ojos a la vez) y cerrar un ojo mucho rato se ignoran. Abre los dos ojos antes del siguiente guiño.")
                } header: {
                    Label("Control facial", systemImage: "face.smiling")
                }
                Section {
                    row("hand.point.right", "Apunta a tu derecha 👉", "Siguiente paso. Vale el índice o el pulgar con el puño cerrado.")
                    row("hand.point.left", "Apunta a tu izquierda 👈", "Paso anterior.")
                    row("hand.thumbsup", "Pulgar arriba 👍", "Abre o colapsa los ingredientes.")
                    row("hand.raised", "Palma abierta ✋ un segundo", "Pausa o reanuda el temporizador más próximo.")
                } header: {
                    Label("Control con la mano", systemImage: "hand.thumbsup")
                }
                Section {
                    row("iphone.gen3", "Apoya el dispositivo de pie", "Que la cámara frontal te vea la cara o la mano, a medio metro o un metro.")
                    row("lightbulb", "Con buena luz", "A contraluz o a oscuras cuesta más reconocer los gestos.")
                    row("circle.fill", "El punto de la píldora", "Verde: te ve. Naranja: no te encuentra. Late cuando reconoce un gesto.")
                } header: {
                    Text("Consejos")
                }
            }
            .navigationTitle("Modo manos libres")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("OK") { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func row(_ symbol: String, _ title: LocalizedStringKey, _ detail: LocalizedStringKey) -> some View {
        HStack(alignment: .top, spacing: 14) {
            Image(systemName: symbol)
                .font(.title3)
                .foregroundStyle(.tint)
                .frame(width: 30)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.body.weight(.semibold))
                Text(detail).font(.subheadline).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
    }
}

/// Live face-control meter: closure of each eye over its rest level (with the threshold mark) and the mouth.
private struct FaceLevelsMeter: View {
    let levels: FaceLevels?

    var body: some View {
        VStack(spacing: 10) {
            if let levels {
                bar("Ojo izquierdo · atrás", value: levels.left, mark: levels.winkThreshold, scale: 0.6)
                bar("Ojo derecho · adelante", value: levels.right, mark: levels.winkThreshold, scale: 0.6)
                bar("Boca · ingredientes", value: levels.mouth, mark: MouthOpenDetector.defaultOpenThreshold, scale: 1)
            } else {
                Label("Ponte frente a la cámara", systemImage: "faceid")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: 90)
            }
        }
        .padding(.vertical, 4)
        .animation(.linear(duration: 0.08), value: levels)
    }

    /// `scale`: value that fills the bar (eyes move little, so they're magnified).
    private func bar(_ title: LocalizedStringKey, value: Double, mark: Double, scale: Double) -> some View {
        let fraction = min(1, value / scale)
        let markFraction = min(1, mark / scale)
        let reached = value >= mark
        return VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.primary.opacity(0.08))
                    Capsule().fill(reached ? Color.accentColor : Color.secondary.opacity(0.5))
                        .frame(width: max(8, geo.size.width * fraction))
                    Rectangle().fill(Color.primary.opacity(0.5))
                        .frame(width: 2, height: 14)
                        .offset(x: geo.size.width * markFraction - 1)
                }
            }
            .frame(height: 10)
        }
    }
}

/// The app never plays audio of its own in cook mode: keep the user's music or video playing when the
/// camera (hands-free) starts.
enum AudioMixing {
    static func keepOthersPlaying() {
        let audio = AVAudioSession.sharedInstance()
        try? audio.setCategory(.ambient, mode: .default, options: [.mixWithOthers])
        // An inactive session lets the camera/ARKit activate it with its own (non-mixable) setup, which
        // interrupts other apps' audio and video. Activating it ourselves as mixable keeps them playing.
        try? audio.setActive(true)
    }

    /// ARKit/AVCapture may touch the audio session while starting up: apply the mixable setup again.
    static func reassertAfterCameraStart() {
        for delay in [0.3, 1.0, 2.5] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { keepOthersPlaying() }
        }
    }
}

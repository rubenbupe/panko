import Foundation
import WebKit
import AVFoundation
import UIKit

/// Video platforms whose page is read on the phone itself (home IP, user's session), without the server downloading anything.
enum VideoPlatform: String, Sendable {
    case tiktok, instagram, youtube

    init?(urlString: String) {
        guard let host = URLComponents(string: urlString.trimmingCharacters(in: .whitespacesAndNewlines))?.host?.lowercased() else { return nil }
        func matches(_ domain: String) -> Bool { host == domain || host.hasSuffix("." + domain) }
        if matches("tiktok.com") { self = .tiktok }
        else if matches("instagram.com") { self = .instagram }
        else if matches("youtube.com") || matches("youtu.be") { self = .youtube }
        else { return nil }
    }

    var name: String {
        switch self {
        case .tiktok: "TikTok"
        case .instagram: "Instagram"
        case .youtube: "YouTube"
        }
    }
}

/// What's obtained from a video on the phone. The full video never leaves the device: only text, audio and frames.
struct VideoCaptureResult {
    var platform: VideoPlatform
    var pageURL: URL
    var title: String?
    var caption: String?
    var author: String?
    var transcript: String?
    var thumbnail: Data?
    var duration: Double?
    var videoBytes: Int?
    /// Extracted audio (m4a, not re-encoded) in a temporary file, for server-side transcription.
    var audioFile: URL?
    var audioBytes: Int?
    var frames: [UIImage] = []
    /// Photo posts (TikTok carousels): full-size images and their text (OCR).
    var photos: [UIImage] = []
    var photoText: String?
    /// What failed along the way (shown in the report; not fatal).
    var notes: [String] = []
    var loginWall = false
}

enum VideoCaptureError: LocalizedError {
    case invalidURL, nothingFound(VideoPlatform), instagramLogin

    var errorDescription: String? {
        switch self {
        case .invalidURL: String(localized: "El enlace no es válido.")
        case .nothingFound(let p): String(localized: "No se ha podido leer el vídeo de \(p.name). Puede que sea privado o que \(p.name) haya cambiado su web.")
        case .instagramLogin: String(localized: "Instagram pide iniciar sesión para ver este reel. Inicia sesión en Ajustes → Importar / Exportar → Instagram.")
        }
    }
}

@MainActor
enum VideoCapture {
    static let userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"

    static func capture(_ urlString: String) async throws -> VideoCaptureResult {
        let trimmed = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed), let platform = VideoPlatform(urlString: trimmed) else { throw VideoCaptureError.invalidURL }

        let page = PageReader()
        let start = platform == .tiktok ? await resolveTikTok(url) : url
        var info = try await page.read(start, platform: platform)
        // TikTok photo carousels: the link goes to /photo/<id>, which carries no data; /video/<id> does.
        if platform == .tiktok, info.videoURL == nil, (info.images ?? []).isEmpty,
           let final = page.finalURL, final.path.contains("/photo/"),
           var components = URLComponents(url: final, resolvingAgainstBaseURL: false) {
            components.path = final.path.replacingOccurrences(of: "/photo/", with: "/video/")
            components.query = nil
            if let videoRoute = components.url { info.merge(try await page.read(videoRoute, platform: platform)) }
        }
        // Instagram without a session: the embed page usually carries the text (and sometimes the video) of public reels.
        if platform == .instagram, info.videoURL == nil, let code = instagramCode(page.finalURL ?? url) {
            let embed = URL(string: "https://www.instagram.com/reel/\(code)/embed/captioned/")!
            let fromEmbed = try await page.read(embed, platform: platform)
            info.merge(fromEmbed)
        }
        var result = VideoCaptureResult(platform: platform, pageURL: page.finalURL ?? url)
        result.title = info.title
        result.caption = info.caption
        result.author = info.author
        result.transcript = info.transcript
        result.duration = info.duration
        result.loginWall = info.loginWall

        if let thumb = info.thumbnailURL.flatMap(URL.init(string:)) {
            result.thumbnail = try? await download(thumb, referer: result.pageURL, toFile: false).data
        }

        let photoURLs = (info.images ?? []).prefix(20).compactMap(URL.init(string:))
        if !photoURLs.isEmpty {
            for photo in photoURLs {
                if let data = try? await download(photo, referer: result.pageURL, toFile: false).data, let image = UIImage(data: data) {
                    result.photos.append(image)
                }
            }
            if result.thumbnail == nil { result.thumbnail = result.photos.first?.jpegData(compressionQuality: 0.9) }
            if result.photos.count < photoURLs.count { result.notes.append(String(localized: "No se pudieron descargar \(photoURLs.count - result.photos.count) fotos.")) }
            if !result.photos.isEmpty {
                let text = await TextRecognizer.recognize(result.photos).joined(separator: "\n")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                result.photoText = text.isEmpty ? nil : text
            }
        }

        if let video = info.videoURL.flatMap(URL.init(string:)) {
            do {
                let (file, _, size) = try await download(video, referer: result.pageURL, toFile: true)
                result.videoBytes = size
                if let file {
                    defer { try? FileManager.default.removeItem(at: file) }
                    let media = try await MediaExtractor.process(file)
                    result.audioFile = media.audio
                    result.audioBytes = media.audio.flatMap { url -> Int? in (try? url.resourceValues(forKeys: [URLResourceKey.fileSizeKey]))?.fileSize }
                    result.frames = media.frames
                    result.duration = result.duration ?? media.duration
                    if media.audio == nil { result.notes.append(String(localized: "El vídeo no tiene pista de audio.")) }
                }
            } catch {
                result.notes.append(String(localized: "No se pudo descargar el vídeo: \(error.localizedDescription)"))
            }
        } else if platform != .youtube {
            if result.photos.isEmpty { result.notes.append(String(localized: "La página no expone la dirección del vídeo.")) }
        } else {
            result.notes.append(String(localized: "YouTube: el vídeo no se descarga en el móvil (irá por el servidor con la URL)."))
        }

        let hasText = !(result.caption ?? "").isEmpty || !(result.transcript ?? "").isEmpty || result.photoText != nil
        if !hasText && result.audioFile == nil && result.photos.isEmpty {
            if platform == .instagram && result.loginWall { throw VideoCaptureError.instagramLogin }
            throw VideoCaptureError.nothingFound(platform)
        }
        return result
    }

    /// Short links (vm./vt.tiktok.com) → final URL; photo posts (/photo/<id>) are read via /video/<id>.
    static func resolveTikTok(_ url: URL) async -> URL {
        var target = url
        let host = url.host?.lowercased() ?? ""
        if host.hasPrefix("vm.") || host.hasPrefix("vt.") || url.path.hasPrefix("/t/") {
            var request = URLRequest(url: url, timeoutInterval: 10)
            request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
            let session = URLSession(configuration: .ephemeral, delegate: StopAtFirstRedirect(), delegateQueue: nil)
            if let (_, response) = try? await session.data(for: request),
               let http = response as? HTTPURLResponse, let location = http.value(forHTTPHeaderField: "Location"),
               let resolved = URL(string: location, relativeTo: url)?.absoluteURL {
                target = resolved
            }
        }
        guard target.path.contains("/photo/"), var c = URLComponents(url: target, resolvingAgainstBaseURL: false) else { return target }
        c.path = target.path.replacingOccurrences(of: "/photo/", with: "/video/")
        c.query = nil
        return c.url ?? target
    }

    private final class StopAtFirstRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest) async -> URLRequest? { nil }
    }

    static func instagramCode(_ url: URL) -> String? {
        let parts = url.pathComponents.filter { $0 != "/" }
        guard let i = parts.firstIndex(where: { ["reel", "reels", "p", "tv"].contains($0) }), i + 1 < parts.count else { return nil }
        return parts[i + 1]
    }

    /// Downloads with the web view's cookies (TikTok's CDN requires them) and the page as Referer.
    private static func download(_ url: URL, referer: URL, toFile: Bool) async throws -> (file: URL?, data: Data?, size: Int) {
        let cookies = await WKWebsiteDataStore.default().httpCookieStore.allCookies()
        let host = url.host?.lowercased() ?? ""
        let pageHost = referer.host?.lowercased() ?? ""
        // Cookies for the video's domain, or for the source site if the video hangs off the same root domain (tiktok.com).
        let sameSite = host.hasSuffix(rootDomain(pageHost))
        let matching = cookies.filter { c in
            let d = c.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
            let forVideo = host == d || host.hasSuffix("." + d)
            let forPage = sameSite && (pageHost == d || pageHost.hasSuffix("." + d))
            return forVideo || forPage
        }
        var request = URLRequest(url: url, timeoutInterval: 60)
        request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        request.setValue(referer.absoluteString, forHTTPHeaderField: "Referer")
        for (k, v) in HTTPCookie.requestHeaderFields(with: matching) { request.setValue(v, forHTTPHeaderField: k) }
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        let session = URLSession(configuration: config)
        if toFile {
            let (temp, response) = try await session.download(for: request)
            try check(response)
            let target = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".mp4")
            try FileManager.default.moveItem(at: temp, to: target)
            let size = (try? target.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            return (target, nil, size)
        } else {
            let (data, response) = try await session.data(for: request)
            try check(response)
            return (nil, data, data.count)
        }
    }

    private static func check(_ response: URLResponse) throws {
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw URLError(.badServerResponse, userInfo: [NSLocalizedDescriptionKey: "HTTP \(http.statusCode)"])
        }
    }

    private static func rootDomain(_ host: String) -> String {
        host.split(separator: ".").suffix(2).joined(separator: ".")
    }
}

/// Data read from the page.
struct VideoPageInfo: Decodable {
    var caption: String?
    var title: String?
    var author: String?
    var videoURL: String?
    var thumbnailURL: String?
    var duration: Double?
    var transcript: String?
    var images: [String]?
    var loginWall = false

    mutating func merge(_ other: VideoPageInfo) {
        caption = caption.nonEmpty ?? other.caption
        title = title.nonEmpty ?? other.title
        author = author.nonEmpty ?? other.author
        videoURL = videoURL.nonEmpty ?? other.videoURL
        thumbnailURL = thumbnailURL.nonEmpty ?? other.thumbnailURL
        duration = duration ?? other.duration
        transcript = transcript.nonEmpty ?? other.transcript
        if (images ?? []).isEmpty { images = other.images }
    }

    var isComplete: Bool { caption.nonEmpty != nil && (videoURL.nonEmpty != nil || !(images ?? []).isEmpty) }
}

private extension Optional where Wrapped == String {
    var nonEmpty: String? {
        guard let s = self?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty else { return nil }
        return s
    }
}

/// Loads the page in an invisible web view (persistent store: keeps the Instagram session if the user signs in)
/// and runs the platform extractor until it finds data or time runs out.
@MainActor
final class PageReader: NSObject, WKNavigationDelegate {
    private var webView: WKWebView?
    private var loaded: CheckedContinuation<Void, Error>?
    private(set) var finalURL: URL?

    func read(_ url: URL, platform: VideoPlatform, timeout: TimeInterval = 15) async throws -> VideoPageInfo {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.mediaTypesRequiringUserActionForPlayback = .all
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 1280, height: 900), configuration: config)
        web.customUserAgent = VideoCapture.userAgent
        web.navigationDelegate = self
        webView = web
        defer { web.stopLoading(); web.navigationDelegate = nil; webView = nil }

        if platform == .youtube {
            // In the EU, YouTube first shows a cookie consent wall; this cookie marks it as answered (rejected).
            for host in [".youtube.com"] {
                if let cookie = HTTPCookie(properties: [.domain: host, .path: "/", .name: "SOCS", .value: "CAI", .secure: "TRUE",
                                                        .expires: Date().addingTimeInterval(3600 * 24 * 365)]) {
                    await config.websiteDataStore.httpCookieStore.setCookie(cookie)
                }
            }
        }
        try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
            loaded = c
            web.load(URLRequest(url: url, timeoutInterval: 25))
            // Pages that never finish loading (ads, video): after 12 s whatever is there is read.
            Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(12))
                self?.finishLoad(nil)
            }
        }
        finalURL = web.url

        var best = VideoPageInfo()
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if let info = try? await extract(web, platform: platform) {
                best.merge(info)
                best.loginWall = best.loginWall || info.loginWall
                let done = platform == .youtube ? best.caption.nonEmpty != nil : best.isComplete
                if done { break }
            }
            try? await Task.sleep(for: .seconds(1))
        }
        finalURL = web.url ?? finalURL
        return best
    }

    private func extract(_ web: WKWebView, platform: VideoPlatform) async throws -> VideoPageInfo? {
        let value = try await web.callAsyncJavaScript(VideoExtractors.script, arguments: ["platform": platform.rawValue], contentWorld: .page)
        guard let value, JSONSerialization.isValidJSONObject(value) else { return nil }
        let data = try JSONSerialization.data(withJSONObject: value)
        return try JSONDecoder().decode(VideoPageInfo.self, from: data)
    }

    nonisolated func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        MainActor.assumeIsolated { finishLoad(nil) }
    }

    nonisolated func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        MainActor.assumeIsolated { finishLoad(error) }
    }

    nonisolated func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        MainActor.assumeIsolated { finishLoad(error) }
    }

    /// Don't open the TikTok/Instagram/YouTube app (universal links) from the web view.
    nonisolated func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                             decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let scheme = navigationAction.request.url?.scheme?.lowercased()
        let allow = scheme == "http" || scheme == "https" || scheme == "about" || scheme == "blob" || scheme == "data"
        MainActor.assumeIsolated { decisionHandler(allow ? .allow : .cancel) }
    }

    private func finishLoad(_ error: Error?) {
        guard let c = loaded else { return }
        loaded = nil
        // A failure after redirects (e.g. when trying to open the app) doesn't prevent reading what already loaded.
        if let error = error as? URLError, error.code != .cancelled { c.resume(throwing: error) } else { c.resume() }
    }
}

/// Per-platform extractors (JavaScript run in the page). Later the server will serve them as versioned
/// configuration so they can be fixed without releasing the app.
enum VideoExtractors {
    static let script = #"""
    const P = platform;
    const html = document.documentElement.outerHTML;
    const unesc = (s) => { try { return JSON.parse('"' + s + '"'); } catch (e) { return s; } };
    const meta = (p) => { const m = document.querySelector(`meta[property="${p}"],meta[name="${p}"]`); return m ? m.content : null; };
    const r = { caption: null, title: null, author: null, videoURL: null, thumbnailURL: null, duration: null, transcript: null, images: null, loginWall: false };
    if (P === 'tiktok') {
      const s = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
      if (s) {
        try {
          const d = JSON.parse(s.textContent);
          const it = d.__DEFAULT_SCOPE__['webapp.video-detail'].itemInfo.itemStruct;
          // `contents` keeps the description's line breaks (in `desc` they come flattened).
          const lines = (it.contents || []).map(c => c.desc).filter(x => typeof x === 'string');
          r.caption = lines.length > 1 ? lines.join('\n') : it.desc;
          r.author = it.author && (it.author.nickname || it.author.uniqueId);
          if (it.imagePost && it.imagePost.images) {
            r.images = it.imagePost.images.map(i => i.imageURL && i.imageURL.urlList && i.imageURL.urlList[0]).filter(Boolean);
            const c = it.imagePost.cover; if (c && c.imageURL && c.imageURL.urlList) r.thumbnailURL = c.imageURL.urlList[0];
          } else if (it.video) {
            r.videoURL = it.video.playAddr || it.video.downloadAddr || null;
            r.thumbnailURL = it.video.originCover || it.video.cover || null;
            r.duration = it.video.duration || null;
          }
        } catch (e) {}
      }
    } else if (P === 'instagram') {
      let m = html.match(/"video_versions":\s*\[\s*\{[^\]]*?"url":\s*"([^"]+)"/);
      if (m) r.videoURL = unesc(m[1]);
      if (!r.videoURL) { m = html.match(/"video_url":\s*"([^"]+)"/); if (m) r.videoURL = unesc(m[1]); }
      if (!r.videoURL) { m = html.match(/\\"video_url\\":\s*\\"(.*?)\\"/); if (m) r.videoURL = unesc(unesc(m[1])); }
      m = html.match(/"caption":\s*\{[^{}]*?"text":\s*"((?:[^"\\]|\\.)*)"/);
      if (m) r.caption = unesc(m[1]);
      if (!r.caption) { const c = document.querySelector('.Caption'); if (c) { const clone = c.cloneNode(true); clone.querySelectorAll('.CaptionUsername,.CaptionComments').forEach(n => n.remove()); r.caption = clone.innerText; } }
      m = html.match(/"username":\s*"([^"]+)"/); if (m) r.author = m[1];
      if (!r.author) { const u = document.querySelector('.UsernameText,.CaptionUsername'); if (u) r.author = u.innerText; }
      r.loginWall = location.pathname.startsWith('/accounts/login') || !!document.querySelector('input[name="username"][type="text"]');
    } else if (P === 'youtube') {
      const pr = window.ytInitialPlayerResponse;
      if (pr && pr.videoDetails) {
        r.title = pr.videoDetails.title;
        r.caption = pr.videoDetails.shortDescription;
        r.author = pr.videoDetails.author;
        r.duration = Number(pr.videoDetails.lengthSeconds) || null;
        const th = pr.videoDetails.thumbnail && pr.videoDetails.thumbnail.thumbnails;
        if (th && th.length) r.thumbnailURL = th[th.length - 1].url;
        try {
          const tracks = pr.captions.playerCaptionsTracklistRenderer.captionTracks;
          if (tracks && tracks.length) {
            const t = tracks.find(x => (x.languageCode || '').startsWith('es')) || tracks[0];
            const res = await fetch(t.baseUrl + '&fmt=json3', { credentials: 'include' });
            const text = await res.text();
            if (text) {
              const j = JSON.parse(text);
              r.transcript = (j.events || []).map(e => (e.segs || []).map(s => s.utf8).join('')).join(' ').replace(/\s+/g, ' ').trim() || null;
            }
          }
        } catch (e) {}
      }
    }
    if (!r.videoURL) { const v = document.querySelector('video'); if (v && v.currentSrc && !v.currentSrc.startsWith('blob:')) r.videoURL = v.currentSrc; }
    if (!r.caption) r.caption = meta('og:description') || meta('description');
    if (!r.title) r.title = meta('og:title');
    if (!r.thumbnailURL) r.thumbnailURL = meta('og:image');
    return r;
    """#
}

/// Audio (not re-encoded) and frames of a downloaded video.
enum MediaExtractor {
    struct Output { var audio: URL?; var frames: [UIImage]; var duration: Double? }

    static func process(_ video: URL, frameCount: Int = 6) async throws -> Output {
        let asset = AVURLAsset(url: video)
        let duration = try await asset.load(.duration).seconds
        var output = Output(audio: nil, frames: [], duration: duration.isFinite ? duration : nil)

        if let source = try await asset.loadTracks(withMediaType: .audio).first {
            // Only the audio track, copied as-is (AAC → m4a); if it can't be copied, it's re-encoded to AAC.
            let audioOnly = AVMutableComposition()
            if let track = audioOnly.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
                try track.insertTimeRange(CMTimeRange(start: .zero, duration: try await asset.load(.duration)), of: source, at: .zero)
                for preset in [AVAssetExportPresetPassthrough, AVAssetExportPresetAppleM4A] {
                    let target = FileManager.default.temporaryDirectory.appendingPathComponent("panko-audio-\(UUID().uuidString).m4a")
                    guard let exporter = AVAssetExportSession(asset: audioOnly, presetName: preset) else { continue }
                    exporter.outputURL = target
                    exporter.outputFileType = .m4a
                    await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
                        exporter.exportAsynchronously { c.resume() }
                    }
                    if exporter.status == .completed { output.audio = target; break }
                    try? FileManager.default.removeItem(at: target)
                }
            }
        }

        if duration.isFinite, duration > 0 {
            let generator = AVAssetImageGenerator(asset: asset)
            generator.appliesPreferredTrackTransform = true
            generator.maximumSize = CGSize(width: 1280, height: 1280)
            generator.requestedTimeToleranceBefore = CMTime(seconds: 0.5, preferredTimescale: 600)
            generator.requestedTimeToleranceAfter = CMTime(seconds: 0.5, preferredTimescale: 600)
            for i in 0..<frameCount {
                let t = duration * (Double(i) + 0.5) / Double(frameCount)
                if let cg = try? await generator.image(at: CMTime(seconds: t, preferredTimescale: 600)).image {
                    output.frames.append(UIImage(cgImage: cg))
                }
            }
        }
        return output
    }
}

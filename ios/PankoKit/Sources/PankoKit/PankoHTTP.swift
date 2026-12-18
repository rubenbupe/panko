import Foundation

/// HTTP session for feed and recipe downloads. Same as `URLSession.shared`, but redirects to
/// `http://` are changed to `https://`: App Transport Security blocks plain-text ones and some blogs
/// (e.g. Smitten Kitchen → FeedBurner) redirect that way.
public enum PankoHTTP {
    public static let session: URLSession = URLSession(configuration: .default, delegate: RedirectUpgrader(), delegateQueue: nil)

    final class RedirectUpgrader: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            guard let url = request.url, url.scheme?.lowercased() == "http",
                  var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
                completionHandler(request)
                return
            }
            components.scheme = "https"
            if components.port == 80 { components.port = nil }
            var upgraded = request
            upgraded.url = components.url ?? url
            completionHandler(upgraded)
        }
    }
}

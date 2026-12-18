import SwiftUI
import UIKit
import SafariServices

/// Built-in browser: websites open in Safari inside the app (`SFSafariViewController`), on top of whatever
/// is on screen (also from sheets). Used directly and as the whole app's `openURL`, so
/// links from `Link` and from text with links also stay in the app.
@MainActor
enum InAppBrowser {
    static func canOpen(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased() else { return false }
        return scheme == "http" || scheme == "https"
    }

    /// Opens `url` in the built-in browser; if it isn't a website or there's nowhere to present it, the system opens it.
    static func open(_ url: URL) {
        guard canOpen(url), let top = topViewController() else {
            UIApplication.shared.open(url)
            return
        }
        let configuration = SFSafariViewController.Configuration()
        configuration.barCollapsingEnabled = true
        let safari = SFSafariViewController(url: url, configuration: configuration)
        safari.preferredControlTintColor = AppAccent.current.uiColor
        safari.dismissButtonStyle = .close
        top.present(safari, animated: true)
    }

    /// Action for `\.openURL`: websites to the built-in browser, the rest (panko://, mailto:, tel:…) to the system.
    static var openURLAction: OpenURLAction {
        OpenURLAction { url in
            guard canOpen(url) else { return .systemAction }
            open(url)
            return .handled
        }
    }

    private static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        let window = scene?.windows.first { $0.isKeyWindow } ?? scene?.windows.first
        var top = window?.rootViewController
        while let presented = top?.presentedViewController, !presented.isBeingDismissed { top = presented }
        return top
    }
}

/// Text with detected, tappable links (URLs).
enum LinkText {
    static func detect(_ text: String) -> AttributedString {
        var result = AttributedString(text)
        guard text.contains("http") || text.contains("www."),
              let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return result }
        let ns = text as NSString
        for match in detector.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            guard let url = match.url, let range = Range(match.range, in: text),
                  let lower = AttributedString.Index(range.lowerBound, within: result),
                  let upper = AttributedString.Index(range.upperBound, within: result) else { continue }
            result[lower..<upper].link = url
        }
        return result
    }
}

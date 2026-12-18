import SwiftUI
import PankoKit

/// Local preference keys (Settings → General). They all live in the device's `UserDefaults`.
enum Prefs {
    /// First day of the plan week: 2 = Monday (default), 1 = Sunday, 7 = Saturday.
    static let weekStart = "plan.weekStart"
    static let showUnsorted = "library.showUnsorted"
    static let autoHideChecked = "shopping.autoHideChecked"
    static let clipboardDetection = "import.clipboardDetection"
    static let keepScreenOn = "cook.keepScreenOn"
    /// Live Activity (Lock Screen / Dynamic Island) with the current step while cook mode is open.
    static let cookLiveActivity = "cook.liveActivity"
    /// Default units for the recipe page and cook mode (the recipe page lets you change them on the fly).
    static let units = "recipe.units"
    static let cookTextSize = "cook.textSize"
    /// Forces dark mode in cook mode (by default it follows the system appearance).
    static let cookDarkBackground = "cook.darkBackground"
    /// Cook mode hands-free mode (`HandsFreeMode`: off, face, hand).
    static let handsFreeMode = "cook.handsFreeMode"
    /// Face control sensitivity (0.6 = pronounced gestures … 2 = very subtle).
    static let handsFreeSensitivity = "cook.handsFreeSensitivity"
    static let smartHighlights = "recipe.smartHighlights"
    /// Last clipboard text already offered for import (so the prompt isn't repeated).
    static let lastClipboardOffer = "import.lastClipboardOffer"
    /// App theme (`AppTheme`): system, light or dark.
    static let appTheme = "app.theme"
    /// With "Original" units, adds the metric equivalent of cups, ounces and pounds in gray (like Android).
    static let showMetricEquivalent = "recipe.showMetricEquivalent"
    /// Quantities as fractions or decimals (`QuantityStyle`).
    static let quantityStyle = "recipe.quantityStyle"
    static let boldQuantity = "recipe.boldQuantity"
    /// Show ingredients' parenthetical notes ("(cerdo y ternera)").
    static let showIngredientNotes = "recipe.showIngredientNotes"
    /// iPhone tab order (comma-separated `AppSection` rawValues).
    static let tabOrder = "app.tabOrder"
    /// Hidden tabs (comma-separated rawValues). Recipes and Settings are never hidden.
    static let hiddenTabs = "app.hiddenTabs"
    /// No longer read: plan sections are shared by the space now (`mealSection`, AR §4.5). Kept so "Reset settings"
    /// clears the old device-only value.
    static let hiddenMeals = "plan.hiddenMeals"
    /// What tapping a day in the plan calendar does (`PlanDayTap`).
    static let planDayTap = "plan.dayTap"
    /// When purchased items disappear if "Hide purchased" is on (`HideCheckedDelay`).
    static let hideCheckedDelay = "shopping.hideCheckedDelay"
    /// Suggest the website's RSS feed when importing a recipe.
    static let detectFeedsOnImport = "import.detectFeeds"
    /// Text size of the recipe page (same steps as `cookTextSize`: 70 %…180 %).
    static let recipeTextSize = "recipe.textSize"
    /// Keep the screen on while a recipe page is open.
    static let recipeKeepScreenOn = "recipe.keepScreenOn"
    /// Notify when a timer ends (local notification, or a system alarm on iOS 26+). Off: the timer only shows in the app.
    static let timerAlerts = "timers.alerts"

    /// Text size steps shared by cook mode and the recipe page.
    static let textSizeRange: ClosedRange<Double> = 0.7...1.8
    static func smallerText(_ value: Double) -> Double { max(textSizeRange.lowerBound, ((value - 0.1) * 10).rounded() / 10) }
    static func largerText(_ value: Double) -> Double { min(textSizeRange.upperBound, ((value + 0.1) * 10).rounded() / 10) }

    static func registerDefaults() {
        UserDefaults.standard.register(defaults: [
            weekStart: 2,
            showUnsorted: true,
            autoHideChecked: false,
            clipboardDetection: true,
            keepScreenOn: true,
            cookLiveActivity: true,
            cookTextSize: 1.0,
            cookDarkBackground: false,
            handsFreeMode: "off",
            handsFreeSensitivity: 1.2,
            smartHighlights: true,
            appTheme: AppTheme.system.rawValue,
            showMetricEquivalent: true,
            quantityStyle: QuantityStyle.fractions.rawValue,
            boldQuantity: true,
            showIngredientNotes: true,
            tabOrder: "",
            hiddenTabs: "",
            hiddenMeals: "",
            planDayTap: PlanDayTap.recipes.rawValue,
            hideCheckedDelay: HideCheckedDelay.instant.rawValue,
            detectFeedsOnImport: true,
            recipeTextSize: 1.0,
            recipeKeepScreenOn: false,
            timerAlerts: true,
        ])
    }

    /// Settings → Reset settings: every app preference on this device, back to its default. Never touches data
    /// (recipes, plan, shopping, account, sync state, cook history, running timers, search history).
    static let resettableKeys: [String] = [
        weekStart, showUnsorted, autoHideChecked, clipboardDetection, keepScreenOn, cookLiveActivity, units,
        cookTextSize, cookDarkBackground, handsFreeMode, handsFreeSensitivity, smartHighlights, appTheme,
        showMetricEquivalent, quantityStyle, boldQuantity, showIngredientNotes, tabOrder, hiddenTabs, hiddenMeals,
        planDayTap, hideCheckedDelay, detectFeedsOnImport, recipeTextSize, recipeKeepScreenOn, timerAlerts,
        LibraryPrefs.layoutKey, LibraryPrefs.sortKey, LibraryPrefs.ascendingKey, LibraryPrefs.macLayoutKey,
        AppAccent.storageKey, AppIconChoice.storageKey,
        "shopping.checkedCollapsed", "shopping.groupBy", "planCalendarWeekView",
        "discover.layout", "discover.postsMode", "timers.corner",
    ]

    @MainActor
    static func resetAll() {
        let defaults = UserDefaults.standard
        for key in resettableKeys { defaults.removeObject(forKey: key) }
        #if !targetEnvironment(macCatalyst)
        AppIconSync.apply(AppIconChoice.effective)
        #endif
    }
}

enum AppTheme: String, CaseIterable, Identifiable {
    case system, light, dark
    var id: String { rawValue }
    var title: String {
        switch self {
        case .system: String(localized: "Sistema", comment: "tema de la app")
        case .light: String(localized: "Claro", comment: "apariencia clara")
        case .dark: String(localized: "Oscuro", comment: "apariencia oscura")
        }
    }
    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

enum PlanDayTap: String, CaseIterable, Identifiable {
    case recipes, notes
    var id: String { rawValue }
    var title: String {
        switch self {
        case .recipes: String(localized: "Mostrar recetas")
        case .notes: String(localized: "Abrir notas del día")
        }
    }
}

/// Hide purchased: "Never" equals `autoHideChecked = false`; the rest, `true` with this delay.
enum HideCheckedDelay: String, CaseIterable, Identifiable {
    case never, instant, delayed
    var id: String { rawValue }
    var title: String {
        switch self {
        case .never: String(localized: "Nunca", comment: "ocultar comprados")
        case .instant: String(localized: "Al instante", comment: "ocultar comprados")
        case .delayed: String(localized: "Tras unos segundos", comment: "ocultar comprados")
        }
    }
    static let delay: Duration = .seconds(3)

    static var current: HideCheckedDelay {
        let d = UserDefaults.standard
        guard d.bool(forKey: Prefs.autoHideChecked) else { return .never }
        return HideCheckedDelay(rawValue: d.string(forKey: Prefs.hideCheckedDelay) ?? "") == .delayed ? .delayed : .instant
    }
}

/// Ingredient format (Settings → Recipes): fractions/decimals, notes, metric equivalent and bold.
struct IngredientFormat: Equatable {
    var style: QuantityStyle
    var showNotes: Bool
    var metricEquivalent: Bool
    var boldQuantity: Bool

    static var current: IngredientFormat {
        let d = UserDefaults.standard
        return IngredientFormat(
            style: QuantityStyle(rawValue: d.string(forKey: Prefs.quantityStyle) ?? "") ?? .fractions,
            // `registerDefaults` sets all three to true; `bool(forKey:)` also understands "NO"/"YES" from launch arguments.
            showNotes: d.bool(forKey: Prefs.showIngredientNotes),
            metricEquivalent: d.bool(forKey: Prefs.showMetricEquivalent),
            boldQuantity: d.bool(forKey: Prefs.boldQuantity))
    }

    /// Removes the parentheses ("(cerdo y ternera)") and the spaces they leave.
    static func removingNotes(_ line: String) -> String {
        var result = ""
        var depth = 0
        for c in line {
            if c == "(" { depth += 1; continue }
            if c == ")", depth > 0 { depth -= 1; continue }
            if depth == 0 { result.append(c) }
        }
        guard depth == 0 else { return line }
        var cleaned = result.replacingOccurrences(of: " ,", with: ",")
        while cleaned.contains("  ") { cleaned = cleaned.replacingOccurrences(of: "  ", with: " ") }
        cleaned = cleaned.trimmingCharacters(in: .whitespaces)
        while cleaned.hasSuffix(",") { cleaned.removeLast(); cleaned = cleaned.trimmingCharacters(in: .whitespaces) }
        return cleaned.isEmpty ? line : cleaned
    }
}

/// Current ingredient format, observable: views that call `RecipeActions.displayLine` during their
/// `body` redraw on their own when it changes in Settings (Observation tracks the read of `format`).
@Observable
final class IngredientFormatStore: @unchecked Sendable {
    static let shared = IngredientFormatStore()
    private(set) var format = IngredientFormat.current
    @ObservationIgnored private var observer: NSObjectProtocol?

    private init() {
        observer = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self else { return }
            let new = IngredientFormat.current
            if new != self.format { self.format = new }
        }
    }
}

enum WeekStart: Int, CaseIterable, Identifiable {
    case monday = 2, sunday = 1, saturday = 7
    var id: Int { rawValue }
    /// Day name in the system language (rawValue = `Calendar` index 1…7, Sunday = 1).
    var title: String {
        let symbols = Calendar.current.standaloneWeekdaySymbols
        return symbols[rawValue - 1].capitalized(with: .current)
    }
}

extension Calendar {
    /// Plan calendar: Gregorian, in the system language and with the first weekday from Settings.
    /// Planner calendar. Cached per first weekday and time zone: it's used in every cell
    /// and row, and creating a `Calendar` per access made plan scrolling janky.
    static var planner: Calendar {
        let raw = UserDefaults.standard.integer(forKey: Prefs.weekStart)
        let start = (1...7).contains(raw) ? raw : 2
        let zone = TimeZone.current
        if let cached = plannerCache, cached.firstWeekday == start, cached.timeZone == zone { return cached }
        var c = Calendar(identifier: .gregorian)
        // System language for display; the first day and the week rule (ISO) are set separately so as
        // not to depend on the region.
        c.locale = .current
        c.firstWeekday = start
        c.minimumDaysInFirstWeek = 4
        c.timeZone = zone
        plannerCache = c
        return c
    }
    nonisolated(unsafe) private static var plannerCache: Calendar?

    static let mondayFirst: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.locale = .current
        c.firstWeekday = 2
        c.minimumDaysInFirstWeek = 4
        return c
    }()

    func startOfWeek(for date: Date) -> Date {
        dateInterval(of: .weekOfYear, for: date)?.start ?? startOfDay(for: date)
    }
}

extension Locale {
    static let spanish = Locale(identifier: "es_ES")
}

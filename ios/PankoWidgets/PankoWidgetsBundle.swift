import SwiftUI
import WidgetKit

/// On Mac (Catalyst) only the meal plan and shopping widgets: no Live Activities, AlarmKit or controls there.
@main
struct PankoWidgetsBundle: WidgetBundle {
    var body: some Widget {
        MealPlanWidget()
        ShoppingWidget()
        #if !targetEnvironment(macCatalyst)
        TimerLiveActivity()
        CookingLiveActivity()
        if #available(iOS 26.0, *) {
            AlarmTimerLiveActivity()
        }
        if #available(iOS 18.0, *) {
            ShoppingListControl()
            NewTimerControl()
        }
        #endif
    }
}

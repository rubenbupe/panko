// iOS only: Mac Catalyst has no Live Activities or Control Center controls.
#if !targetEnvironment(macCatalyst)
import SwiftUI
import WidgetKit

// Control Center / Lock Screen / Action button controls (iOS 18+). Not on Mac.

@available(iOS 18.0, *)
struct ShoppingListControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "com.panko.control.shopping") {
            ControlWidgetButton(action: OpenShoppingControlIntent()) {
                Label("Lista de la compra", systemImage: "cart")
            }
        }
        .displayName("Lista de la compra")
        .description("Abre la lista de la compra.")
    }
}

@available(iOS 18.0, *)
struct NewTimerControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "com.panko.control.newTimer") {
            ControlWidgetButton(action: NewTimerControlIntent()) {
                Label("Nuevo temporizador", systemImage: "timer")
            }
        }
        .displayName("Nuevo temporizador")
        .description("Abre Panko para crear un temporizador.")
    }
}
#endif

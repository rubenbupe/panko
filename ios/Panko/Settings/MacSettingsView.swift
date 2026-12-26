import SwiftUI
import SwiftData

#if targetEnvironment(macCatalyst)
/// Mac Settings window (⌘,): sections in a sidebar and the selected one on the right, like System
/// Settings, instead of the iPhone-style pushed pages. Reuses the same section views.
struct MacSettingsView: View {
    @State private var page: SettingsPage? = LaunchArgs.value("-openSettingsPage").flatMap(SettingsPage.init(rawValue:)) ?? .general
    @Bindable private var account = AccountStore.shared
    @AppStorage(AppAccent.storageKey) private var accent: AppAccent = .fallback

    var body: some View {
        NavigationSplitView {
            List(selection: $page) {
                Section {
                    row(.account, "Cuenta", "person.crop.circle.fill", .indigo)
                }
                Section {
                    row(.general, "General", "gearshape.fill", .gray)
                    row(.notifications, "Notificaciones", "bell.badge.fill", .red)
                    row(.sync, "Sincronización", "arrow.triangle.2.circlepath", .blue)
                    row(.language, "Idioma", "globe", .teal)
                    row(.accent, "Color de la app", "paintpalette.fill", accent.color)
                    row(.cards, "Tarjetas de recetas", "rectangle.grid.2x2.fill", .orange)
                }
                Section {
                    row(.data, "Importar / Exportar", "arrow.up.arrow.down", .orange)
                    row(.feeds, "Feeds de Descubrir", "safari.fill", .purple)
                }
                Section {
                    row(.about, "Acerca de Panko", "info.circle.fill", .green)
                }
                Section {
                    ResetSettingsButton()
                }
            }
            .listStyle(.sidebar)
            .navigationSplitViewColumnWidth(min: 190, ideal: 210, max: 260)
            .toolbar(removing: .sidebarToggle)
        } detail: {
            NavigationStack {
                pageView(page ?? .general).labeledContentStyle(MacTrailingLabeledContent())
            }
            .id(page)
        }
        .navigationSplitViewStyle(.balanced)
        .background(MacSettingsWindowConfigurator().frame(width: 0, height: 0))
    }

    private func row(_ page: SettingsPage, _ title: LocalizedStringKey, _ symbol: String, _ color: Color) -> some View {
        // Small rounded tiles, as in System Settings' sidebar.
        Label {
            Text(title)
        } icon: {
            Image(systemName: symbol)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 20, height: 20)
                .background(color.gradient, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
        }
        .tag(page)
    }

    @ViewBuilder private func pageView(_ page: SettingsPage) -> some View {
        switch page {
        case .account: AccountSettingsView()
        case .general: GeneralSettingsView()
        case .notifications: NotificationSettingsView()
        case .sync: SyncSettingsView()
        case .language: LanguageSettingsView()
        case .accent: AccentPickerView()
        case .appIcon: GeneralSettingsView()  // no alternate icons on Mac
        case .data: DataSettingsView()
        case .feeds: FeedsList().navigationTitle("Feeds de Descubrir")
        case .about: AboutView()
        case .cards: CardDesignerView()
        }
    }
}

/// Settings window: fixed-ish size, title in the toolbar.
private struct MacSettingsWindowConfigurator: UIViewRepresentable {
    func makeUIView(context: Context) -> Probe { Probe() }
    func updateUIView(_ view: Probe, context: Context) {}

    final class Probe: UIView {
        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard let scene = window?.windowScene else { return }
            scene.title = String(localized: "Ajustes")
            scene.sizeRestrictions?.minimumSize = CGSize(width: 720, height: 520)
            scene.sizeRestrictions?.maximumSize = CGSize(width: 980, height: 900)
            scene.titlebar?.toolbarStyle = .unified
        }
    }
}
#endif

#if targetEnvironment(macCatalyst)
/// Mac settings rows: label on the left, control hugging its content on the right (as in System Settings),
/// instead of pop-up buttons stretched across the whole row.
struct MacTrailingLabeledContent: LabeledContentStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 12) {
            label(configuration)
            Spacer(minLength: 12)
            configuration.content
                .fixedSize()
                .foregroundStyle(.secondary)
        }
    }

    /// Title with any subtitle below it in secondary footnote, as the iOS style does.
    @ViewBuilder private func label(_ configuration: Configuration) -> some View {
        if #available(iOS 18, macCatalyst 18, *) {
            VStack(alignment: .leading, spacing: 2) {
                Group(subviews: configuration.label) { subviews in
                    ForEach(Array(subviews.enumerated()), id: \.offset) { index, view in
                        if index == 0 {
                            view
                        } else {
                            view.font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        } else {
            configuration.label
        }
    }
}
#endif

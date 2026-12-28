import SwiftUI
import SwiftData
import UniformTypeIdentifiers
import PankoKit

/// Sheets that can be opened from a recipe menu.
enum RecipeSheet: Identifiable {
    case edit(Recipe)
    case plan(Recipe, servings: Int)
    /// Several recipes to the same day (multi-select).
    case planMany([Recipe])
    case organize([Recipe])
    /// «Move to…» / «Copy to…» another space.
    case transfer(TransferMode, [Recipe])
    case newRecipe(folder: UUID?, tag: UUID?)
    case importWeb(folder: UUID?)
    case importText(folder: UUID?)
    case importScan(folder: UUID?, source: ScanImportView.Source?)
    case importPDF(folder: UUID?)
    case newTag
    case editTag(Tag)
    case shopping([ShoppingPick])
    case cook(Recipe)
    /// Not a sheet: the host turns it into the PDF share sheet.
    case exportPDF(Recipe)
    /// Not a sheet: the host saves the recipe as a `.panko` file.
    case exportPanko(Recipe)

    var id: String {
        switch self {
        case .edit(let r): "edit-\(r.id)"
        case .plan(let r, _): "plan-\(r.id)"
        case .planMany(let rs): "planmany-" + rs.map(\.id.uuidString).joined()
        case .organize(let rs): "organize-" + rs.map(\.id.uuidString).joined()
        case .transfer(let mode, let rs): "transfer-\(mode)-" + rs.map(\.id.uuidString).joined()
        case .newRecipe: "new"
        case .importWeb: "web"
        case .importText: "text"
        case .importScan: "scan"
        case .importPDF: "pdf"
        case .newTag: "newTag"
        case .editTag(let t): "tag-\(t.id)"
        case .shopping(let picks): "shopping-" + picks.map(\.id.uuidString).joined()
        case .cook(let r): "cook-\(r.id)"
        case .exportPDF(let r): "pdfexport-\(r.id)"
        case .exportPanko(let r): "pankoexport-\(r.id)"
        }
    }

    /// Opens full screen instead of as a sheet.
    var isFullScreen: Bool {
        if case .cook = self { true } else { false }
    }
}

extension EnvironmentValues {
    /// Opens a recipe in the current navigation stack.
    @Entry var openRecipe: (Recipe) -> Void = { _ in }
}

/// Context menu of a recipe card: quick actions on top, then organizing, then the rest.
struct RecipeContextMenuItems: View {
    let recipe: Recipe
    @Binding var sheet: RecipeSheet?
    @Binding var deleting: [Recipe]?
    @Environment(\.modelContext) private var context
    @Environment(\.openRecipe) private var openRecipe
    @AppStorage("recipe.units") private var units: UnitSystem = .original

    var body: some View {
        ControlGroup {
            Button { sheet = .cook(recipe) } label: { Label("Cocinar", systemImage: "play") }
                .disabled(recipe.stepLines.isEmpty && recipe.ingredientLines.isEmpty)
            Button { sheet = .plan(recipe, servings: max(recipe.servings, 1)) } label: {
                Label("Al plan", systemImage: "calendar.badge.plus")
            }
            Button { sheet = .shopping([ShoppingPick(recipe: recipe)]) } label: {
                Label("A la compra", systemImage: "cart.badge.plus")
            }
            .disabled(recipe.ingredientLines.isEmpty)
        }
        .controlGroupStyle(.compactMenu)
        Section {
            Button { sheet = .edit(recipe) } label: { Label("Editar", systemImage: "pencil") }
            if RecipeHistoryLink.spaceID(for: recipe) != nil {
                Button {
                    RecipeHistoryLink.pending = recipe.id
                    openRecipe(recipe)
                } label: { Label("Historial", systemImage: "clock.arrow.circlepath") }
            }
            Button { sheet = .organize([recipe]) } label: { Label("Carpetas y etiquetas", systemImage: "tag") }
            Button { RecipeActions.duplicate(recipe, in: context) } label: {
                Label("Duplicar", systemImage: "plus.square.on.square")
            }
            RecipeTransferMenuItems(recipes: [recipe], sheet: $sheet)
            // the same submenu as the recipe's share button
            Menu {
                RecipeShareItems(recipe: recipe, units: units, exportPanko: { sheet = .exportPanko(recipe) }) {
                    sheet = .exportPDF(recipe)
                }
            } label: { Label("Compartir", systemImage: "square.and.arrow.up") }
        }
        Section {
            DestructiveMenuButton("Eliminar receta", systemImage: "trash") { deleting = [recipe] }
        }
    }
}

/// The ways to share a recipe: its share button on the recipe page and «Compartir» in a card's context menu.
struct RecipeShareItems: View {
    let recipe: Recipe
    var factor: Double = 1
    var units: UnitSystem = .original
    var exportPanko: (() -> Void)?
    let exportPDF: () -> Void

    var body: some View {
        ShareLink(item: RecipeActions.plainText(recipe, factor: factor, units: units)) {
            Label("Texto", systemImage: "doc.plaintext")
        }
        ShareLink(item: RecipeActions.markdown(recipe, factor: factor, units: units)) {
            Label("Markdown", systemImage: "number")
        }
        if let s = recipe.sourceURL, let url = URL(string: s) {
            ShareLink(item: url) { Label("Enlace", systemImage: "link") }
        }
        Section {
            Button(action: exportPDF) { Label("Exportar PDF", systemImage: "doc.richtext") }
            if let exportPanko {
                Button(action: exportPanko) { Label("Exportar archivo .panko", systemImage: "doc.zipper") }
            }
        }
    }
}

/// Larger preview of a recipe card while its context menu is open.
struct RecipeMenuPreview: View {
    let recipe: Recipe
    var body: some View {
        // The library's card (the context menu preview doesn't inherit the grid's environment).
        RecipeCard(recipe: recipe, height: 280).frame(width: 300)
            .environment(\.cutoutCards, true)
    }
}

/// Presents the sheets and the delete confirmation of the recipe menus.
private struct RecipeActionHost: ViewModifier {
    @Binding var sheet: RecipeSheet?
    @Binding var deleting: [Recipe]?
    var onDeleted: () -> Void
    /// After moving or copying recipes to another space (default: `onDeleted` after a move, as they left).
    var onTransferred: ((TransferMode) -> Void)?
    @State private var pdfExport: RecipePDFExport?
    @State private var pankoFile: PankoFile?
    @State private var pankoName = ""
    @State private var exportError: String?
    @Environment(\.modelContext) private var context
    @Environment(\.openRecipe) private var openRecipe
    @AppStorage("recipe.units") private var units: UnitSystem = .original

    private var modalSheet: Binding<RecipeSheet?> {
        Binding {
            sheet.flatMap { s -> RecipeSheet? in
                if s.isFullScreen { return nil }
                if case .exportPDF = s { return nil }
                if case .exportPanko = s { return nil }
                return s
            }
        } set: { sheet = $0 }
    }

    private var fullScreen: Binding<RecipeSheet?> {
        Binding { sheet.flatMap { $0.isFullScreen ? $0 : nil } } set: { sheet = $0 }
    }

    func body(content: Content) -> some View {
        content
            .fullScreenCover(item: fullScreen) { sheet in
                if case .cook(let r) = sheet { CookModeView(recipe: r, units: units) }
            }
            .sheet(item: modalSheet) { sheet in
                switch sheet {
                case .edit(let r): RecipeEditorView(recipe: r)
                case .plan(let r, let servings): AddToPlanSheet(recipe: r, servings: servings)
                case .planMany(let rs): AddToPlanSheet(recipes: rs)
                case .organize(let rs): FoldersAndTagsSheet(recipes: rs)
                case .newRecipe(let folder, let tag):
                    RecipeEditorView(recipe: nil, draft: RecipeDraft(folder: folder, tag: tag)) { openRecipe($0) }
                case .importWeb(let folder):
                    ImportRecipeView(folder: folder) { openRecipe($0) }
                case .importText(let folder):
                    TextImportView(folder: folder) { openRecipe($0) }
                case .importScan(let folder, let source):
                    ScanImportView(mode: .recipe(folder: folder), initialSource: source) { openRecipe($0) }
                case .importPDF(let folder):
                    PDFImportView(folder: folder) { openRecipe($0) }
                case .newTag: TagEditorSheet(tag: nil)
                case .editTag(let t): TagEditorSheet(tag: t)
                case .shopping(let picks): AddToShoppingSheet(picks: picks)
                case .transfer(let mode, let rs):
                    RecipeTransferSheet(mode: mode, recipes: rs) { done in
                        if let onTransferred { onTransferred(done) } else if done == .move { onDeleted() }
                    }
                case .cook, .exportPDF, .exportPanko: EmptyView()
                }
            }
            .onChange(of: sheet?.id) {
                switch sheet {
                case .exportPDF(let r):
                    sheet = nil
                    pdfExport = RecipePDFExport([r], container: context.container, units: units)
                case .exportPanko(let r):
                    sheet = nil
                    pankoName = BackupService.recipeFileName(r)
                    pankoFile = PankoFile(data: BackupService.exportRecipe(r, context: context))
                default: break
                }
            }
            .pdfExport($pdfExport)
            .pankoFileExporter(document: $pankoFile, defaultFilename: pankoName) { exportError = $0.localizedDescription }
            .alert(exportError ?? "", isPresented: Binding(get: { exportError != nil }, set: { if !$0 { exportError = nil } })) {
                Button("OK", role: .cancel) {}
            }
            .confirmationDialog(deleteTitle, isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                                titleVisibility: .visible) {
                // Plural in the catalog: with a single recipe, "Delete recipe".
                Button("Eliminar \(deleting?.count ?? 0) recetas", role: .destructive) {
                    RecipeActions.delete(deleting ?? [], in: context)
                    deleting = nil
                    onDeleted()
                }
            } message: {
                Text("Esta acción no se puede deshacer.")
            }
    }

    private var deleteTitle: Text {
        guard let deleting else { return Text(verbatim: "") }
        return deleting.count == 1 ? Text("¿Eliminar «\(deleting[0].title)»?") : Text("¿Eliminar \(deleting.count) recetas?")
    }
}

extension View {
    func recipeActionHost(sheet: Binding<RecipeSheet?>, deleting: Binding<[Recipe]?>, onDeleted: @escaping () -> Void = {},
                          onTransferred: ((TransferMode) -> Void)? = nil) -> some View {
        modifier(RecipeActionHost(sheet: sheet, deleting: deleting, onDeleted: onDeleted, onTransferred: onTransferred))
    }
}

/// «Move to…» and «Copy to…» another space, only when signed in and there is a space the recipes can go to.
struct RecipeTransferMenuItems: View {
    let recipes: [Recipe]
    @Binding var sheet: RecipeSheet?

    var body: some View {
        if !RecipeTransfer.targets(for: recipes).isEmpty {
            Button { sheet = .transfer(.move, recipes) } label: { Label("Mover a…", systemImage: "rectangle.portrait.and.arrow.forward") }
            Button { sheet = .transfer(.copy, recipes) } label: { Label("Copiar a…", systemImage: "doc.on.doc") }
        }
    }
}

/// "+" menu to add recipes (in this order: Add manually · From link… · Smart import).
struct AddRecipeMenuItems: View {
    @Binding var sheet: RecipeSheet?
    var scannerAvailable: Bool? = nil
    var folder: UUID?
    var tag: UUID?
    @Environment(\.importFileAction) private var importFile

    var body: some View {
        Button { sheet = .newRecipe(folder: folder, tag: tag) } label: { Label("Añadir manualmente", systemImage: "square.and.pencil") }
        Button { sheet = .importWeb(folder: folder) } label: { Label("Desde enlace…", systemImage: "safari") }
        Section("Importación inteligente") {
            if scannerAvailable ?? DocumentScannerView.isSupported {
                Button { sheet = .importScan(folder: folder, source: .camera) } label: { Label("Escanear…", systemImage: "doc.viewfinder") }
            }
            Button { sheet = .importScan(folder: folder, source: .library) } label: { Label("Desde foto…", systemImage: "photo") }
            Button { sheet = .importText(folder: folder) } label: { Label("Desde texto…", systemImage: "text.alignleft") }
            // Only with AI for files (AR §6.6: otherwise it doesn't appear).
            if AccountStore.shared.aiAllows("file") {
                Button { sheet = .importPDF(folder: folder) } label: { Label("Desde PDF…", systemImage: "doc.richtext") }
            }
        }
        Section {
            Button { importFile() } label: { Label("Importar archivo…", systemImage: "doc.badge.arrow.up") }
        }
    }
}

extension EnvironmentValues {
    /// Opens the file picker to import a `.panko` file (installed by `RecipeFileImportHost`).
    @Entry var importFileAction: () -> Void = {}
}

/// Import file (`.panko` backup or recipe): merges by id. If a single recipe comes in, it opens in the
/// editor for review; if several, the count is shown.
struct RecipeFileImportHost: ViewModifier {
    /// Optional external request to open the picker (Mac menu bar File → Import File…).
    var trigger: Binding<Bool>?
    @Environment(\.modelContext) private var context
    @State private var showImporter = false
    @State private var message: String?
    @State private var review: Recipe?

    init(trigger: Binding<Bool>? = nil) {
        self.trigger = trigger
    }

    func body(content: Content) -> some View {
        content
            .environment(\.importFileAction) { showImporter = true }
            .onChange(of: trigger?.wrappedValue ?? false) { _, requested in
                guard requested else { return }
                trigger?.wrappedValue = false
                showImporter = true
            }
            .pankoFileImporter(isPresented: $showImporter, allowedContentTypes: PankoFile.importableContentTypes) { result in
                do {
                    let url = try result.get()
                    let access = url.startAccessingSecurityScopedResource()
                    defer { if access { url.stopAccessingSecurityScopedResource() } }
                    let before = Set(((try? context.fetch(FetchDescriptor<Recipe>())) ?? []).map(\.id))
                    let count = try BackupService.importData(try Data(contentsOf: url), into: context)
                    if count == 1, let new = ((try? context.fetch(FetchDescriptor<Recipe>())) ?? []).first(where: { !before.contains($0.id) }) {
                        review = new
                    } else {
                        message = count == 0 ? String(localized: "No había recetas nuevas en el archivo.") : String(localized: "Importadas \(count) recetas.")
                    }
                } catch {
                    message = String(localized: "No se pudo importar el archivo: \(error.localizedDescription)")
                }
            }
            .sheet(item: $review) { RecipeEditorView(recipe: $0) }
            .alert(message ?? "", isPresented: Binding(get: { message != nil }, set: { if !$0 { message = nil } })) {
                Button("OK", role: .cancel) {}
            }
    }
}


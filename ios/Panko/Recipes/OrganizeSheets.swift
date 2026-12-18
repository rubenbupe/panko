import SwiftUI
import SwiftData

/// "Folders and tags": edits those of a recipe, adds to several at once or, with `onPick`, only picks
/// (e.g. before saving a recipe from Discover).
struct FoldersAndTagsSheet: View {
    let recipes: [Recipe]
    var onDone: (() -> Void)?
    var onPick: ((_ folders: [UUID], _ tags: [UUID]) -> Void)?

    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Query(filter: #Predicate<RecipeCollection> { !$0.trashed && !$0.offSpace }, sort: \RecipeCollection.name)
    private var collections: [RecipeCollection]
    @Query(filter: #Predicate<Tag> { !$0.trashed && !$0.offSpace }, sort: \Tag.name) private var tags: [Tag]
    @Query(filter: #Predicate<Recipe> { !$0.trashed && !$0.offSpace }) private var allRecipes: [Recipe]

    @State private var folderIDs: Set<UUID>
    @State private var tagIDs: Set<UUID>
    @State private var newFolder = false
    @State private var newTag = false

    private var isBulk: Bool { onPick == nil && recipes.count != 1 }

    init(recipes: [Recipe], onDone: (() -> Void)? = nil) {
        self.recipes = recipes
        self.onDone = onDone
        let single = recipes.count == 1 ? recipes.first : nil
        _folderIDs = State(initialValue: Set(single?.collectionIDs ?? []))
        _tagIDs = State(initialValue: Set(single?.tagIDs ?? []))
    }

    /// Only pick folders and tags; `onPick` receives the selection when "Save" is tapped.
    init(pickingFolders folders: [UUID] = [], tags: [UUID] = [], onPick: @escaping (_ folders: [UUID], _ tags: [UUID]) -> Void) {
        recipes = []
        self.onPick = onPick
        _folderIDs = State(initialValue: Set(folders))
        _tagIDs = State(initialValue: Set(tags))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if isBulk {
                        Text("Se añadirán las carpetas y etiquetas elegidas a \(recipes.count) recetas.")
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                    header("Carpetas", addLabel: "Nueva carpeta") { newFolder = true }
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 100, maximum: 140), spacing: 12)], spacing: 14) {
                        ForEach(collections) { c in
                            Button { toggle(&folderIDs, c.id) } label: {
                                FolderTile(name: c.name, count: allRecipes.filter { $0.collectionIDs.contains(c.id) }.count,
                                           previews: allRecipes.filter { $0.collectionIDs.contains(c.id) },
                                           selected: folderIDs.contains(c.id))
                                    .overlay(alignment: .topTrailing) {
                                        if folderIDs.contains(c.id) { SelectionMark(selected: true).padding(4) }
                                    }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    if collections.isEmpty {
                        Text("Aún no tienes carpetas.").foregroundStyle(.secondary)
                    }
                    header("Etiquetas", addLabel: "Nueva etiqueta") { newTag = true }
                    FlowLayout(spacing: 8, lineSpacing: 8) {
                        ForEach(tags) { t in
                            Button { toggle(&tagIDs, t.id) } label: {
                                TagChip(name: t.name, color: t.tagColor, selected: tagIDs.contains(t.id))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    if tags.isEmpty {
                        Text("Aún no tienes etiquetas.").foregroundStyle(.secondary)
                    }
                }
                .padding(20)
            }
            .navigationTitle("Carpetas y etiquetas")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel("Cancelar")
                }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isBulk ? "Añadir" : "Guardar", action: save)
                        .fontWeight(.semibold)
                        .accentProminentButton()
                        .buttonBorderShape(.capsule)
                }
            }
            .newFolderAlert(isPresented: $newFolder) { folderIDs.insert($0.id) }
            .sheet(isPresented: $newTag) {
                TagEditorSheet(tag: nil) { tagIDs.insert($0.id) }
            }
        }
    }

    private func header(_ title: LocalizedStringKey, addLabel: LocalizedStringKey, add: @escaping () -> Void) -> some View {
        HStack {
            Text(title).font(.title3.weight(.bold))
            Spacer()
            Button(action: add) { NavDisc(systemImage: "plus") }
                .accessibilityLabel(addLabel)
        }
    }

    private func toggle(_ set: inout Set<UUID>, _ id: UUID) {
        if set.contains(id) { set.remove(id) } else { set.insert(id) }
    }

    private func save() {
        if let onPick {
            dismiss()
            onPick(collections.map(\.id).filter(folderIDs.contains), tags.map(\.id).filter(tagIDs.contains))
            return
        }
        if isBulk {
            RecipeActions.add(collections: folderIDs, tags: tagIDs, to: recipes, in: context)
        } else if let r = recipes.first {
            let orderedFolders = collections.map(\.id).filter(folderIDs.contains)
            let orderedTags = tags.map(\.id).filter(tagIDs.contains)
            if Set(r.collectionIDs) != folderIDs || Set(r.tagIDs) != tagIDs {
                r.collectionIDs = orderedFolders
                r.tagIDs = orderedTags
                r.touch()
                try? context.save()
            }
        }
        dismiss()
        onDone?()
    }
}

/// Create or edit a tag (name + palette color).
struct TagEditorSheet: View {
    let tag: Tag?
    var onSave: ((Tag) -> Void)?

    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var color: TagColor
    @FocusState private var focused: Bool

    init(tag: Tag?, onSave: ((Tag) -> Void)? = nil) {
        self.tag = tag
        self.onSave = onSave
        _name = State(initialValue: tag?.name ?? "")
        _color = State(initialValue: tag?.tagColor ?? .blue)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Nombre", text: $name)
                        .focused($focused)
                        .submitLabel(.done)
                }
                Section("Color") {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 5), spacing: 14) {
                        ForEach(TagColor.allCases) { c in
                            Button { color = c } label: {
                                Circle().fill(c.color)
                                    .frame(width: 40, height: 40)
                                    .overlay {
                                        if c == color {
                                            Image(systemName: "checkmark").font(.headline.weight(.bold)).foregroundStyle(.white)
                                        }
                                    }
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(c.title)
                            .accessibilityAddTraits(c == color ? .isSelected : [])
                        }
                    }
                    .padding(.vertical, 6)
                }
                Section("Vista previa") {
                    TagChip(name: name.isEmpty ? String(localized: "Etiqueta") : name, color: color)
                }
            }
            .navigationTitle(tag == nil ? "Nueva etiqueta" : "Editar etiqueta")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar") { dismiss() } }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tag == nil ? "Crear" : "Guardar", action: save)
                        .fontWeight(.semibold)
                        .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear { focused = tag == nil }
        }
        .presentationDetents([.medium, .large])
    }

    private func save() {
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        let target = tag ?? Tag(name: trimmed)
        if tag == nil { context.insert(target) }
        target.name = trimmed
        target.color = color.rawValue
        target.touch()
        try? context.save()
        dismiss()
        onSave?(target)
    }
}

// MARK: - Folder alerts

private struct NewFolderAlert: ViewModifier {
    @Binding var isPresented: Bool
    var onCreate: (RecipeCollection) -> Void
    @Environment(\.modelContext) private var context
    @State private var name = ""

    func body(content: Content) -> some View {
        content.alert("Nueva carpeta", isPresented: $isPresented) {
            TextField("Nombre", text: $name)
            Button("Cancelar", role: .cancel) { name = "" }
            Button("Crear") {
                let trimmed = name.trimmingCharacters(in: .whitespaces)
                name = ""
                guard !trimmed.isEmpty else { return }
                let c = RecipeCollection(name: trimmed)
                context.insert(c)
                try? context.save()
                onCreate(c)
            }
        } message: {
            Text("Escribe un nombre para la carpeta.")
        }
    }
}

private struct FolderRenameAlert: ViewModifier {
    @Binding var collection: RecipeCollection?
    @Environment(\.modelContext) private var context
    @State private var name = ""

    func body(content: Content) -> some View {
        content
            .alert("Renombrar carpeta", isPresented: Binding(get: { collection != nil }, set: { if !$0 { collection = nil } })) {
                TextField("Nombre", text: $name)
                Button("Cancelar", role: .cancel) {}
                Button("Guardar") {
                    let trimmed = name.trimmingCharacters(in: .whitespaces)
                    guard !trimmed.isEmpty, let c = collection else { return }
                    c.name = trimmed
                    c.touch()
                    try? context.save()
                }
            }
            .onChange(of: collection) { _, c in name = c?.name ?? "" }
    }
}

private struct FolderDeleteDialog: ViewModifier {
    @Binding var collection: RecipeCollection?
    var onDelete: () -> Void
    @Environment(\.modelContext) private var context

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "¿Eliminar la carpeta «\(collection?.name ?? "")»?",
            isPresented: Binding(get: { collection != nil }, set: { if !$0 { collection = nil } }),
            titleVisibility: .visible
        ) {
            Button("Eliminar carpeta", role: .destructive) {
                guard let c = collection else { return }
                onDelete()
                RecipeActions.deleteCollection(c, in: context)
                collection = nil
            }
        } message: {
            Text("Las recetas no se borran; solo dejan de estar en esta carpeta.")
        }
    }
}

extension View {
    func newFolderAlert(isPresented: Binding<Bool>, onCreate: @escaping (RecipeCollection) -> Void = { _ in }) -> some View {
        modifier(NewFolderAlert(isPresented: isPresented, onCreate: onCreate))
    }

    func folderRenameAlert(collection: Binding<RecipeCollection?>) -> some View {
        modifier(FolderRenameAlert(collection: collection))
    }

    func folderDeleteDialog(collection: Binding<RecipeCollection?>, onDelete: @escaping () -> Void = {}) -> some View {
        modifier(FolderDeleteDialog(collection: collection, onDelete: onDelete))
    }
}

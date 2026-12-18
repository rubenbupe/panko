import SwiftUI
import SwiftData

/// Cook log entries of a recipe (newest first).
private struct CookLogQuery {
    static func entries(_ all: [CookLog], recipeID: UUID) -> [CookLog] {
        all.filter { $0.recipeID == recipeID }.sorted { $0.cookedAt > $1.cookedAt }
    }
}

/// "Last note" callout shown above the ingredients, so it's in view when cooking the recipe again.
struct CookLogLastNote: View {
    let recipeID: UUID
    @Query(filter: #Predicate<CookLog> { !$0.trashed && !$0.offSpace }) private var all: [CookLog]

    var body: some View {
        if let last = CookLogQuery.entries(all, recipeID: recipeID).first(where: { !$0.note.isEmpty }) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    Image(systemName: "note.text")
                    Text("Última nota")
                    Text("·")
                    Text(last.cookedAt.formatted(.relative(presentation: .named)))
                }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)
                Text(last.note)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(alignment: .leading) {
                Rectangle().fill(Color.brand).frame(width: 3)
            }
            .background(Color.cardBackground)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .accessibilityElement(children: .combine)
        }
    }
}

/// "Cooking log": how many times the recipe was cooked and each entry (date, servings, note).
struct CookLogSection: View {
    let recipeID: UUID
    @Environment(\.modelContext) private var context
    @Query(filter: #Predicate<CookLog> { !$0.trashed && !$0.offSpace }) private var all: [CookLog]
    @State private var showAll = false
    @State private var deleting: CookLog?
    @State private var editing: CookLog?
    @State private var draftNote = ""

    private static let preview = 5

    var body: some View {
        let entries = CookLogQuery.entries(all, recipeID: recipeID)
        if let last = entries.first {
            VStack(alignment: .leading, spacing: 10) {
                Text("Diario de cocina").font(.title3.weight(.bold))
                Text("Cocinada \(entries.count) veces · última \(last.cookedAt.formatted(.relative(presentation: .named)))")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                VStack(spacing: 0) {
                    let shown = showAll ? entries : Array(entries.prefix(Self.preview))
                    ForEach(Array(shown.enumerated()), id: \.element.id) { index, entry in
                        row(entry)
                        if index < shown.count - 1 { Divider() }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 4)
                .cardBackground(radius: 18)
                if !showAll, entries.count > Self.preview {
                    Button("Mostrar todo (\(entries.count))") { withAnimation(.snappy) { showAll = true } }
                        .font(.subheadline.weight(.semibold))
                }
            }
            .confirmationDialog("¿Eliminar este registro?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                                titleVisibility: .visible) {
                Button("Eliminar", role: .destructive) {
                    deleting?.softDelete()
                    try? context.save()
                    deleting = nil
                }
            }
            .alert("Nota", isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } })) {
                TextField("Notas para la próxima vez (opcional)", text: $draftNote, axis: .vertical)
                Button("Cancelar", role: .cancel) { editing = nil }
                Button("Guardar") {
                    if let editing {
                        editing.note = draftNote.trimmingCharacters(in: .whitespacesAndNewlines)
                        editing.touch()
                        try? context.save()
                    }
                    editing = nil
                }
            }
        }
    }

    private func row(_ entry: CookLog) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(entry.cookedAt.formatted(date: .abbreviated, time: .omitted)).fontWeight(.semibold)
                Spacer()
                if entry.servings > 0 {
                    Text("\(entry.servings) raciones").foregroundStyle(.secondary).monospacedDigit()
                }
            }
            if !entry.note.isEmpty {
                Text(entry.note)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .contextMenu {
            Button { draftNote = entry.note; editing = entry } label: { Label("Editar nota", systemImage: "pencil") }
            Button(role: .destructive) { deleting = entry } label: { Label("Eliminar", systemImage: "trash") }
        }
    }
}

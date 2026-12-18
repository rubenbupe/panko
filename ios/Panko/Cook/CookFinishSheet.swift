import SwiftUI

/// What is logged for a recipe when cooking finishes.
struct CookFinishDraft: Identifiable, Equatable {
    let recipeID: UUID
    let title: String
    /// 0 = the recipe has no servings (the stepper is hidden).
    var servings: Int
    var note: String = ""
    var id: UUID { recipeID }
}

/// "How did it go?": optional note for next time and servings cooked. Skipping (or closing) still logs the cook,
/// without a note.
struct CookFinishSheet: View {
    @Binding var drafts: [CookFinishDraft]
    let onClose: () -> Void
    @FocusState private var focused: UUID?

    var body: some View {
        NavigationStack {
            Form {
                ForEach($drafts) { $draft in
                    Section {
                        TextField("Notas para la próxima vez (opcional)", text: $draft.note, axis: .vertical)
                            .lineLimit(3...6)
                            .focused($focused, equals: draft.id)
                        if draft.servings > 0 {
                            Stepper(value: $draft.servings, in: 1...1000) {
                                Text("\(draft.servings) raciones")
                                    .contentTransition(.numericText())
                                    .monospacedDigit()
                            }
                        }
                    } header: {
                        if drafts.count > 1 { Text(draft.title) }
                    }
                }
            }
            .navigationTitle("¿Qué tal ha salido?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Omitir") {
                        for i in drafts.indices { drafts[i].note = "" }
                        onClose()
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Guardar", action: onClose)
                }
            }
            .onAppear { focused = drafts.first?.id }
        }
        .presentationDetents([.medium, .large])
    }
}

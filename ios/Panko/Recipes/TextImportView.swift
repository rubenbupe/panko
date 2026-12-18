import SwiftUI
import PankoKit

/// "From text…": paste a full recipe and Panko splits out title, ingredients, steps and notes.
struct TextImportView: View {
    var folder: UUID?
    var onCreate: (Recipe) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var draft: RecipeDraft?
    @FocusState private var focused: Bool

    var body: some View {
        if let draft {
            RecipeEditorView(recipe: nil, draft: draft) { recipe in
                dismiss()
                onCreate(recipe)
            }
        } else {
            form
        }
    }

    private var form: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                Text("Pega una receta entera. Panko reconoce las secciones «Ingredientes», «Preparación» y «Notas», las raciones y la numeración de los pasos.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                TextEditor(text: $text)
                    .focused($focused)
                    .scrollContentBackground(.hidden)
                    .padding(10)
                    .background(Color.cardBackground, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(alignment: .topLeading) {
                        if text.isEmpty {
                            Text("Bizcocho de yogur\n4 raciones\n\nIngredientes:\n- 3 huevos\n…\n\nPreparación:\n1. …")
                                .foregroundStyle(.tertiary)
                                .padding(.horizontal, 15)
                                .padding(.vertical, 18)
                                .allowsHitTesting(false)
                        }
                    }
                PasteButton(payloadType: String.self) { strings in
                    if let s = strings.first { text = s }
                }
                .buttonBorderShape(.capsule)
            }
            .padding(20)
            .background(Color.screenBackground)
            .navigationTitle("Desde texto")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar") { dismiss() } }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Continuar") {
                        draft = RecipeDraft(imported: TextRecipeParser.parse(text), imageData: nil, folder: folder)
                    }
                    .fontWeight(.semibold)
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onAppear { focused = true }
        }
    }
}

import SwiftUI
import PankoKit

// MARK: - Glass

extension View {
    /// Interactive Liquid Glass on iOS 26+; material with an edge and a soft shadow before.
    @ViewBuilder
    func cookGlass<S: Shape>(_ shape: S, interactive: Bool = true) -> some View {
        if #available(iOS 26, *) {
            self.glassEffect(interactive ? .regular.interactive() : .regular, in: shape)
        } else {
            self.background(.regularMaterial, in: shape)
                .overlay(shape.stroke(Color.primary.opacity(0.08), lineWidth: 0.5))
                .shadow(color: .black.opacity(0.07), radius: 8, y: 2)
        }
    }
}

extension View {
    /// Accent-tinted interactive Liquid Glass (iOS 26+); a solid accent fill before.
    @ViewBuilder
    func prominentGlass<S: Shape>(_ shape: S) -> some View {
        if #available(iOS 26, *) {
            self.glassEffect(.regular.tint(Color.brand).interactive(), in: shape)
        } else {
            self.background(Color.brand, in: shape)
        }
    }
}

/// Cook mode bar icon (inside the glass capsule or in a circle).
struct CookBarIcon: View {
    let systemImage: String
    var size: CGFloat = 44

    var body: some View {
        Image(systemName: systemImage)
            .font(.system(size: 19, weight: .medium))
            .foregroundStyle(.primary)
            .frame(width: size, height: size)
            .contentShape(Rectangle())
    }
}

/// Round disc (kept for compatibility: glass on iOS 26, translucent disc before).
struct CookDisc: View {
    let systemImage: String
    /// `nil` = accent color.
    var tint: Color?
    var size: CGFloat = 38
    var filled = false

    var body: some View {
        let glyph = Image(systemName: systemImage)
            .font(.system(size: size * 0.4, weight: .semibold))
            .foregroundStyle(filled ? AnyShapeStyle(Color.onBrand) : (tint.map { AnyShapeStyle($0) } ?? AnyShapeStyle(.tint)))
            .frame(width: size, height: size)
        Group {
            if filled {
                glyph.background(Circle().fill(Color.brand))
            } else {
                glyph.cookGlass(Circle())
            }
        }
        .contentShape(Circle())
    }
}

// MARK: - Scaling

/// Cook mode scaling card inside the ingredients panel (see `ScaleControls`).
struct CookScalePanel: View {
    let recipe: Recipe
    @Binding var factor: Double

    var body: some View {
        ScaleControls(recipe: recipe, factor: $factor)
            .padding(14)
            .background(Color.screenBackground, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
    }
}

// MARK: - Steps overview

/// Steps list (list button in the bar): tapping one jumps to it.
struct CookStepsSheet: View {
    let title: String
    let steps: [(text: String, section: String?)]
    let current: Int
    let onSelect: (Int) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                List {
                    ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                        let header = step.section != nil && (index == 0 || steps[index - 1].section != step.section)
                        Button {
                            onSelect(index)
                            dismiss()
                        } label: {
                            HStack(alignment: .top, spacing: 12) {
                                Text("\(index + 1)")
                                    .font(.subheadline.weight(.bold).monospacedDigit())
                                    .foregroundStyle(Color.onBrand)
                                    .frame(width: 30, height: 30)
                                    .background(Color.brand, in: Circle())
                                VStack(alignment: .leading, spacing: 4) {
                                    if header, let section = step.section {
                                        Text(section).font(.footnote.weight(.semibold)).foregroundStyle(.tint)
                                    }
                                    Text(step.text)
                                        .foregroundStyle(.primary)
                                        .lineLimit(4)
                                        .multilineTextAlignment(.leading)
                                }
                                Spacer(minLength: 0)
                                if index == current {
                                    Image(systemName: "checkmark").font(.body.weight(.semibold)).foregroundStyle(.tint)
                                }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .id(index)
                        .accessibilityAddTraits(index == current ? .isSelected : [])
                    }
                }
                .onAppear { proxy.scrollTo(current, anchor: .center) }
            }
            .navigationTitle("Pasos")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) { Group {
                    VStack(spacing: 0) {
                        Text("Pasos").font(.headline)
                        Text(title).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) { Button("OK") { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

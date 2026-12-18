import Foundation

/// "Tabular recipe" in the style of Cooking for Engineers: ingredients are rows on the left and each step is a
/// block to their right spanning the rows of what it combines (individual ingredients or the result of previous
/// steps). The ingredient → step relation is inferred by looking for the ingredient's name in the step text
/// (`StepIngredientMatcher`, the same criterion as cook mode highlighting).
///
/// A tree is built: leaves are ingredients and each step is a node whose children are the ingredients that
/// appear for the first time and the groups (previous steps) that the ingredients it mentions already belonged to.
/// A step that mentions nothing continues the last step with ingredients ("Bake 30 minutes"). Walking the tree
/// depth-first, each step's rows end up contiguous.
public struct TabularRecipe: Equatable, Sendable {
    public struct Step: Equatable, Sendable {
        /// Visible number (1, 2, 3…), not counting section headers.
        public var number: Int
        public var text: String
        public var section: String?
        /// Indices (in the ingredient lines) that the text mentions.
        public var mentioned: [Int]
    }

    public struct Row: Equatable, Sendable {
        /// Index in the original ingredient lines.
        public var ingredient: Int
        /// Step (index in `steps`) where it's first used.
        public var step: Int
        /// Empty columns `1...leaderEnd` between the ingredient and its step (0 = none).
        public var leaderEnd: Int
    }

    public struct Block: Equatable, Sendable {
        /// Index in `steps`.
        public var step: Int
        /// Rows (indices in `rows`) it spans.
        public var rows: ClosedRange<Int>
        /// Columns (from 1; 0 is the ingredients column) it occupies.
        public var columns: ClosedRange<Int>
    }

    public var steps: [Step]
    /// Ingredients used, in table order.
    public var rows: [Row]
    /// Ingredients that don't appear in any step (go at the end), in their original order.
    public var unused: [Int]
    public var blocks: [Block]
    /// Steps that can't be associated with any ingredient (e.g. "Preheat the oven" at the start).
    public var unanchoredSteps: [Int]
    /// Number of step columns (not counting the ingredients one).
    public var columnCount: Int

    public func block(forStep step: Int) -> Block? { blocks.first { $0.step == step } }

    /// Table rows belonging to the step (the ones its block spans).
    public func rows(forStep step: Int) -> ClosedRange<Int>? { block(forStep: step)?.rows }
}

extension TabularRecipe {
    private enum Child: Hashable {
        case ingredient(Int)
        case step(Int)
    }

    public static func build(ingredients: [String], steps stepLines: [String]) -> TabularRecipe {
        // Numbered steps (section headers are kept as context).
        var steps: [Step] = []
        var section: String?
        for line in stepLines {
            if IngredientParser.isSection(line) {
                section = IngredientParser.sectionTitle(line)
                continue
            }
            let mentioned = StepIngredientMatcher.indices(in: line, from: ingredients)
            steps.append(Step(number: steps.count + 1, text: line, section: section, mentioned: mentioned))
        }

        var children: [[Child]] = Array(repeating: [], count: steps.count)
        var stepParent: [Int?] = Array(repeating: nil, count: steps.count)
        var ingredientParent: [Int: Int] = [:]
        var unanchored: [Int] = []
        var lastAnchored: Int?

        func root(_ step: Int) -> Int {
            var s = step
            while let p = stepParent[s] { s = p }
            return s
        }

        for (i, step) in steps.enumerated() {
            var kids: [Child] = []
            var seen = Set<Child>()
            for ingredient in step.mentioned {
                let child: Child
                if let owner = ingredientParent[ingredient] {
                    child = .step(root(owner))
                } else {
                    child = .ingredient(ingredient)
                    ingredientParent[ingredient] = i
                }
                if seen.insert(child).inserted { kids.append(child) }
            }
            // No mention, or "Add the curry" (only new ingredients with an "add" verb): continues the previous one.
            let joinsPrevious = kids.isEmpty || (Self.addsToPrevious(step.text) && !kids.contains {
                if case .step = $0 { return true } else { return false }
            })
            if joinsPrevious, let last = lastAnchored, !kids.contains(.step(root(last))) {
                kids.insert(.step(root(last)), at: 0)
            }
            guard !kids.isEmpty else {
                unanchored.append(i)
                continue
            }
            for case .step(let s) in kids { stepParent[s] = i }
            children[i] = kids
            lastAnchored = i
        }

        // Height of each step = its column (children are always earlier steps, so a single pass is enough).
        var height = Array(repeating: 0, count: steps.count)
        var minStep = Array(0..<steps.count) // oldest step in the subtree
        for i in steps.indices where !children[i].isEmpty {
            var h = 1
            for case .step(let s) in children[i] {
                h = max(h, height[s] + 1)
                minStep[i] = min(minStep[i], minStep[s])
            }
            height[i] = h
        }
        let columnCount = height.max() ?? 0

        func sortKey(_ child: Child) -> (Int, Int, Int) {
            switch child {
            case .step(let s): return (0, minStep[s], s)
            case .ingredient(let n): return (1, n, 0)
            }
        }

        var rows: [Row] = []
        var blocks: [Block] = []
        func visit(_ step: Int) {
            let first = rows.count
            for child in children[step].sorted(by: { sortKey($0) < sortKey($1) }) {
                switch child {
                case .step(let s): visit(s)
                case .ingredient(let n): rows.append(Row(ingredient: n, step: step, leaderEnd: height[step] - 1))
                }
            }
            let end = stepParent[step].map { height[$0] - 1 } ?? columnCount
            blocks.append(Block(step: step, rows: first...(rows.count - 1), columns: height[step]...max(end, height[step])))
        }
        let roots = steps.indices.filter { !children[$0].isEmpty && stepParent[$0] == nil }
        for r in roots.sorted(by: { (minStep[$0], $0) < (minStep[$1], $1) }) { visit(r) }
        blocks.sort { $0.step < $1.step }

        let unused = ingredients.indices.filter { !IngredientParser.isSection(ingredients[$0]) &&
            !ingredients[$0].trimmingCharacters(in: .whitespaces).isEmpty && ingredientParent[$0] == nil }

        return TabularRecipe(steps: steps, rows: rows, unused: unused, blocks: blocks,
                             unanchoredSteps: unanchored, columnCount: columnCount)
    }

    /// Verbs that add something to what's already going ("Añade", "Incorpora", "Stir in"…): every lexicon's `addVerbs`.
    static func addsToPrevious(_ text: String) -> Bool {
        let verbs = Lexicons.merged.addVerbs
        return TextNormalizer.words(text).contains { verbs.contains($0) }
    }

    /// Short step text for the cell: the first sentence, cut at a word if it exceeds `maxLength`.
    public static func summary(_ text: String, maxLength: Int = 60) -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        var sentence = trimmed
        var more = false
        if let end = trimmed.range(of: #"[.!?;:](\s|$)"#, options: .regularExpression) {
            more = !trimmed[end.upperBound...].trimmingCharacters(in: .whitespaces).isEmpty
            sentence = more ? String(trimmed[..<end.lowerBound]) : trimmed
        }
        guard sentence.count > maxLength else { return more ? sentence + "…" : sentence }
        let cut = sentence.prefix(maxLength)
        let base = cut.lastIndex(of: " ").map { String(cut[..<$0]) } ?? String(cut)
        return base.trimmingCharacters(in: CharacterSet(charactersIn: " ,;:")) + "…"
    }
}

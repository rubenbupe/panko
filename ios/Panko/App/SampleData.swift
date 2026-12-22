import Foundation
import SwiftData
import UIKit
import PankoKit

/// Sample data for development (launch with the `-seedSampleData` argument).
enum SampleData {
    /// Fixed, deterministic UUID (`00000000-0000-4000-8000-0000000000NN`): if several devices seed
    /// the sample data, sync merges them instead of duplicating them.
    static func fixedID(_ n: Int) -> UUID {
        UUID(uuidString: String(format: "00000000-0000-4000-8000-%012d", n))!
    }

    /// Seeds only if the store is empty (including deleted records or ones received via sync).
    static func seedIfEmpty(_ context: ModelContext) {
        let existing = ((try? context.fetchCount(FetchDescriptor<Recipe>())) ?? 0)
            + ((try? context.fetchCount(FetchDescriptor<RecipeCollection>())) ?? 0)
            + ((try? context.fetchCount(FetchDescriptor<Tag>())) ?? 0)
            + ((try? context.fetchCount(FetchDescriptor<MealPlanEntry>())) ?? 0)
        guard existing == 0 else { return }

        // Folders and tags
        let weeknight = RecipeCollection(name: "Entre semana")
        let baking = RecipeCollection(name: "Repostería")
        let asian = RecipeCollection(name: "Asiática")
        for (i, c) in [weeknight, baking, asian].enumerated() {
            c.id = fixedID(1 + i)
            context.insert(c)
        }

        let favorite = Tag(name: "Favorita", color: .red)
        let quick = Tag(name: "Rápida", color: .green)
        let veggie = Tag(name: "Vegetariana", color: .teal)
        let dessert = Tag(name: "Postre", color: .pink)
        let guests = Tag(name: "Para invitados", color: .purple)
        for (i, t) in [favorite, quick, veggie, dessert, guests].enumerated() {
            t.id = fixedID(10 + i)
            context.insert(t)
        }

        let tortilla = Recipe(title: "Tortilla de patatas")
        tortilla.summary = "La clásica, jugosa por dentro y con cebolla."
        tortilla.sourceName = "Receta de casa"
        tortilla.servings = 4
        tortilla.prepMinutes = 15
        tortilla.cookMinutes = 30
        tortilla.ingredientsText = "600 g de patatas (mejor monalisa)\n1 cebolla grande\n6 huevos\n250 ml de aceite de oliva virgen extra\nSal al gusto"
        tortilla.stepsText = "Pela y corta las patatas en láminas finas y la cebolla en juliana.\nPocha las patatas y la cebolla en el aceite a fuego medio durante 20 minutos.\nEscurre el aceite y mezcla con los huevos batidos y la sal.\nCuaja la tortilla 3 min por cada lado."
        tortilla.notes = "Si la quieres más jugosa, deja reposar la mezcla de patata y huevo 10 minutos antes de cuajar."
        tortilla.isFavorite = true
        tortilla.collectionIDs = [weeknight.id]
        tortilla.tagIDs = [favorite.id, guests.id]
        tortilla.setImage(photo("frying.pan.fill", colors: [0xF6C15B, 0xD9822B]))
        tortilla.extraImageHashes = [
            PhotoStore.save(photo("carrot.fill", colors: [0xE9D8A6, 0xC9A24A])!),
            PhotoStore.save(photo("flame.fill", colors: [0xFFE29A, 0xF0A53A])!),
        ]
        tortilla.lastViewedAt = Date().addingTimeInterval(-600)

        let curry = Recipe(title: "Curry de garbanzos y espinacas")
        curry.summary = "Rápido, vegetal y con mucho sabor."
        curry.servings = 2
        curry.prepMinutes = 10
        curry.cookMinutes = 20
        curry.ingredientsText = "1 cebolla\n2 dientes de ajo\n1 cda de curry en polvo\n1 lata de garbanzos (400 g)\n400 ml de leche de coco\n2 tazas de espinacas frescas\nSal"
        curry.stepsText = "Sofríe la cebolla y el ajo picados 5 minutos.\nAñade el curry y tuesta 30 segundos.\nIncorpora los garbanzos y la leche de coco y cuece 10 minutos.\nAñade las espinacas al final y rectifica de sal."
        curry.nutrition = "Calorías: 420 kcal\nGrasas: 24 g\nHidratos: 38 g\nProteínas: 14 g"
        curry.collectionIDs = [weeknight.id]
        curry.tagIDs = [quick.id, veggie.id]
        curry.setImage(photo("leaf.fill", colors: [0xF2B33D, 0xB5651D]))

        let cookies = Recipe(title: "Galletas de chocolate")
        cookies.summary = "Crujientes por fuera, blanditas por dentro."
        cookies.servings = 12
        cookies.prepMinutes = 15
        cookies.cookMinutes = 12
        cookies.ingredientsText = "Masa:\n115 g de mantequilla\n100 g de azúcar moreno\n1 huevo\n1 cdta de vainilla\n180 g de harina\n½ cdta de bicarbonato\nPara terminar:\n150 g de chocolate negro troceado\n1 pizca de sal en escamas"
        cookies.stepsText = "Bate la mantequilla con el azúcar hasta que esté cremosa.\nAñade el huevo y la vainilla.\nIncorpora la harina y el bicarbonato, y después el chocolate.\nRefrigera la masa 1 hora.\nHornea a 180 °C durante 12 minutos."
        cookies.collectionIDs = [baking.id]
        cookies.tagIDs = [dessert.id]
        cookies.setImage(photo("circle.hexagongrid.fill", colors: [0xC98B4E, 0x7A4A24]))

        let cheesecake = Recipe(title: "Tarta de queso al horno")
        cheesecake.summary = "Cremosa por dentro y tostada por fuera, al estilo vasco."
        cheesecake.sourceURL = "https://www.cocinatest.com/tarta-de-queso"
        cheesecake.sourceName = "cocinatest.com"
        cheesecake.servings = 8
        cheesecake.prepMinutes = 10
        cheesecake.cookMinutes = 45
        cheesecake.ingredientsText = "500 g de queso crema\n3 huevos\n150 g de azúcar\n200 ml de nata para montar (35 % MG)\n1 cda de harina"
        cheesecake.stepsText = "Precalienta el horno a 200 ºC.\nBate el queso con el azúcar y añade los huevos de uno en uno.\nIncorpora la nata y la harina tamizada.\nVierte en un molde forrado con papel de horno.\nHornea 45 minutos hasta que esté muy tostada por arriba.\nDeja enfriar y refrigera al menos 4 horas."
        cheesecake.notes = "Aguanta 3 días en la nevera. Mejor de un día para otro."
        cheesecake.nutrition = "Calorías: 380 kcal\nGrasas: 28 g\nGrasas saturadas: 17 g\nHidratos: 24 g\nAzúcares: 20 g\nProteínas: 7 g"
        cheesecake.collectionIDs = [baking.id]
        cheesecake.tagIDs = [dessert.id, guests.id, favorite.id]
        cheesecake.setImage(photo("birthday.cake.fill", colors: [0xF7E3B5, 0xD49A4A]))
        cheesecake.lastViewedAt = Date().addingTimeInterval(-3600)

        let padThai = Recipe(title: "Pad thai de langostinos")
        padThai.sourceURL = "https://recipeblog.example/pad-thai"
        padThai.sourceName = "recipeblog.example"
        padThai.servings = 2
        padThai.prepMinutes = 20
        padThai.cookMinutes = 10
        padThai.ingredientsText = "200 g de fideos de arroz\n12 langostinos pelados\n2 huevos\n2 cdas de salsa de pescado\n1 cda de azúcar de palma\n1 lima\n50 g de cacahuetes tostados\nBrotes de soja"
        padThai.stepsText = "Remoja los fideos en agua caliente 8 minutos.\nSaltea los langostinos en el wok 2 minutos y reserva.\nCuaja los huevos revueltos, añade los fideos, la salsa de pescado y el azúcar.\nSirve con los langostinos, los cacahuetes, los brotes de soja y la lima."
        padThai.collectionIDs = [asian.id]
        padThai.tagIDs = [quick.id]
        padThai.setImage(photo("takeoutbag.and.cup.and.straw.fill", colors: [0xF4A259, 0xBC4B51]))
        padThai.lastViewedAt = Date().addingTimeInterval(-7200)

        let salad = Recipe(title: "Ensalada de garbanzos")
        salad.servings = 6
        salad.ingredientsText = "2 botes de garbanzos cocidos\n1 pimiento rojo\n1 pepino\n½ cebolla morada\n100 g de queso feta\n3 cdas de aceite de oliva\n1 cda de vinagre de Jerez\nSal y pimienta"
        salad.stepsText = "Escurre y lava los garbanzos.\nPica las verduras en dados pequeños.\nMezcla todo con el feta desmenuzado y aliña."
        salad.collectionIDs = [weeknight.id]
        salad.tagIDs = [veggie.id, quick.id]

        let gazpacho = Recipe(title: "Gazpacho andaluz")
        gazpacho.summary = "Fresquito para el verano."
        gazpacho.servings = 4
        gazpacho.prepMinutes = 15
        gazpacho.ingredientsText = "1 kg de tomates maduros\n1 pimiento verde\n½ pepino\n1 diente de ajo\n50 ml de aceite de oliva\n2 cdas de vinagre\nSal"
        gazpacho.stepsText = "Trocea todas las verduras.\nTritura con el aceite, el vinagre y la sal.\nCuela y enfría en la nevera 2 horas."
        gazpacho.tagIDs = [veggie.id]
        gazpacho.setImage(photo("drop.fill", colors: [0xF25C54, 0xA4161A]))

        let bananaBread = Recipe(title: "Pan de plátano")
        bananaBread.servings = 10
        bananaBread.prepMinutes = 15
        bananaBread.cookMinutes = 60
        bananaBread.ingredientsText = "3 plátanos muy maduros\n2 huevos\n80 ml de aceite de girasol\n100 g de azúcar moreno\n250 g de harina\n1 cdta de levadura química\n1 cdta de canela"
        bananaBread.stepsText = "Precalienta el horno a 180 ºC.\nAplasta los plátanos y mézclalos con los huevos, el aceite y el azúcar.\nAñade la harina, la levadura y la canela.\nHornea 1 hora en un molde rectangular."
        bananaBread.setImage(photo("basket.fill", colors: [0xF9E07F, 0xC08B2C]))

        let recipes = [tortilla, curry, cookies, cheesecake, padThai, salad, gazpacho, bananaBread]
        for (i, r) in recipes.enumerated() {
            r.id = fixedID(20 + i)
            r.createdAt = Date().addingTimeInterval(-Double(recipes.count - i) * 86_400)
            context.insert(r)
        }

        // Plan: today lunch + dinner, tomorrow with dessert, the day after a note.
        let cal = Calendar.current
        let today = DayKey.key(Date())
        let tomorrow = DayKey.key(cal.date(byAdding: .day, value: 1, to: Date())!)
        let after = DayKey.key(cal.date(byAdding: .day, value: 2, to: Date())!)
        let plan: [MealPlanEntry] = [
            MealPlanEntry(day: today, meal: "lunch", title: curry.title, servings: 2, recipeID: curry.id),
            MealPlanEntry(day: today, meal: "dinner", title: tortilla.title, servings: 4, recipeID: tortilla.id),
            MealPlanEntry(day: tomorrow, meal: "dinner", title: padThai.title, servings: 2, recipeID: padThai.id),
            MealPlanEntry(day: tomorrow, meal: "dessert", title: cheesecake.title, servings: 8, recipeID: cheesecake.id),
            MealPlanEntry(day: after, meal: nil, title: "Cena fuera con los amigos", servings: 0, recipeID: nil, kind: .note),
        ]
        for (i, e) in plan.enumerated() {
            e.id = fixedID(40 + i)
            e.sortIndex = i
            context.insert(e)
        }

        // Shopping: curry ingredients (fixed ids too).
        for (i, line) in curry.ingredientLines.enumerated() {
            let p = IngredientParser.parse(line)
            guard !p.isSection, !p.name.isEmpty else { continue }
            let item = ShoppingItem(name: p.name, quantity: p.quantity, unit: p.unit,
                                    category: ShoppingCategorizer.categorize(p.name), recipes: [ShoppingService.ref(curry)])
            item.id = fixedID(60 + i)
            item.createdAt = Date().addingTimeInterval(Double(i))
            context.insert(item)
        }
        try? context.save()
    }

    /// Sample "photo": warm gradient with a large emoji (development data only).
    static func photo(_ emoji: String, colors: [UInt32]) -> Data? {
        let size = CGSize(width: 1200, height: 900)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
            let cg = ctx.cgContext
            let cgColors = colors.map { UIColor(hex: $0).cgColor } as CFArray
            if let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: cgColors, locations: [0, 1]) {
                cg.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: size.width, y: size.height), options: [])
            }
            // "Plate" and soft texture.
            UIColor.white.withAlphaComponent(0.18).setFill()
            cg.fillEllipse(in: CGRect(x: 300, y: 130, width: 640, height: 640))
            UIColor.white.withAlphaComponent(0.10).setFill()
            for i in 0..<14 {
                let x = CGFloat((i * 397) % 1200), y = CGFloat((i * 211) % 900)
                cg.fillEllipse(in: CGRect(x: x, y: y, width: 60 + CGFloat(i % 4) * 30, height: 60 + CGFloat(i % 4) * 30))
            }
            // Illustration with a white SF Symbols symbol.
            let config = UIImage.SymbolConfiguration(pointSize: 360, weight: .regular)
            if let symbol = UIImage(systemName: emoji, withConfiguration: config)?
                .withTintColor(UIColor.white.withAlphaComponent(0.92), renderingMode: .alwaysOriginal) {
                cg.setShadow(offset: CGSize(width: 0, height: 18), blur: 40, color: UIColor.black.withAlphaComponent(0.3).cgColor)
                let rect = CGRect(x: (size.width - symbol.size.width) / 2, y: (size.height - symbol.size.height) / 2,
                                  width: symbol.size.width, height: symbol.size.height)
                symbol.draw(in: rect)
            }
        }
        return image.jpegData(compressionQuality: 0.85)
    }
}

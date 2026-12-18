package com.panko

import androidx.compose.ui.graphics.toArgb
import com.panko.data.db.RecipeEntity
import kotlinx.coroutines.flow.first
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.temporal.TemporalAdjusters

/**
 * Sample data for debugging ONLY ("seed" extra in MainActivity).
 * Uses fixed UUIDs (`00000000-0000-4000-8000-0000000000NN`) and only seeds when there are no recipes, so two
 * seeded and synced devices don't end up with duplicates.
 */
object DebugSeed {
    private fun id(n: Int) = "00000000-0000-4000-8000-%012d".format(n)

    suspend fun run(c: AppContainer) {
        if (c.recipes.getAllRecipes().isNotEmpty()) return
        val existingTags = c.recipes.observeTags().first().map { it.id }.toSet()
        val existingFolders = c.recipes.observeCollections().first().map { it.id }.toSet()
        suspend fun tag(n: Int, name: String, color: String) = id(n).also { if (it !in existingTags) c.recipes.createTag(name, color, it) }
        suspend fun folder(n: Int, name: String) = id(n).also { if (it !in existingFolders) c.recipes.createCollection(name, it) }

        val quick = tag(1, "Rápida", "green")
        val veggie = tag(2, "Vegetariana", "teal")
        val sweet = tag(3, "Dulce", "pink")
        val dinners = folder(11, "Cenas")
        val baking = folder(12, "Repostería")
        val spoon = folder(13, "Cuchara")

        suspend fun recipe(n: Int, r: RecipeEntity) = c.recipes.save(r.copy(id = id(n)), newImage = null, removeImage = false)

        val tortilla = recipe(
            21,
            RecipeEntity(
                id = "",
                title = "Tortilla de patatas",
                summary = "La clásica, jugosa por dentro y con la patata confitada a fuego lento.",
                sourceName = "Recetario de casa",
                servings = 4,
                prepMinutes = 15,
                cookMinutes = 30,
                ingredientsText = """
                    Base:
                    6 huevos
                    700 g de patatas
                    1 cebolla mediana
                    250 ml de aceite de oliva virgen extra
                    Para servir:
                    1 cdta de sal
                    2 rebanadas de pan (opcional)
                """.trimIndent(),
                stepsText = """
                    Pela las patatas y córtalas en láminas finas. Pica la cebolla.
                    Confita las patatas y la cebolla en el aceite a fuego medio durante 20 minutos.
                    Bate los huevos con la sal, escurre las patatas y mézclalas con el huevo. Deja reposar 5 minutos.
                    Cuaja la tortilla 3 minutos por cada lado en una sartén bien caliente.
                """.trimIndent(),
                notes = "Mejor si las patatas son de la variedad Monalisa.\nSe puede hacer sin cebolla.",
                nutrition = "Calorías: 320 kcal\nGrasas: 22 g\nHidratos: 21 g\nProteínas: 11 g",
                isFavorite = true,
                collectionIds = listOf(dinners),
                tagIds = listOf(veggie),
            ),
        )
        val sponge = recipe(
            22,
            RecipeEntity(
                id = "",
                title = "Bizcocho de yogur",
                summary = "El bizcocho de toda la vida, con el vasito de yogur como medida.",
                servings = 8,
                prepMinutes = 10,
                cookMinutes = 35,
                ingredientsText = """
                    1 yogur natural
                    3 huevos
                    2 vasos de harina de trigo
                    1 vaso de azúcar
                    ½ vaso de aceite de girasol
                    1 sobre de levadura química
                    1 limón (la ralladura)
                """.trimIndent(),
                stepsText = """
                    Precalienta el horno a 180 °C con calor arriba y abajo.
                    Bate los huevos con el azúcar hasta que blanqueen y añade el yogur, el aceite y la ralladura de limón.
                    Incorpora la harina tamizada con la levadura con movimientos envolventes.
                    Hornea durante 35 minutos. Deja enfriar 10 minutos antes de desmoldar.
                """.trimIndent(),
                collectionIds = listOf(baking),
                tagIds = listOf(sweet),
            ),
        )
        val salad = recipe(
            23,
            RecipeEntity(
                id = "",
                title = "Ensalada de garbanzos",
                servings = 2,
                prepMinutes = 10,
                ingredientsText = "400 g de garbanzos cocidos\n1 pimiento rojo\n½ cebolla morada\n2 cdas de aceite de oliva\n1 cda de vinagre",
                stepsText = "Escurre y enjuaga los garbanzos.\nPica el pimiento y la cebolla y mézclalo todo con el aliño.",
                tagIds = listOf(quick, veggie),
                collectionIds = listOf(dinners),
            ),
        )
        val lentils = recipe(
            24,
            RecipeEntity(
                id = "",
                title = "Lentejas estofadas con verduras",
                summary = "Un plato de cuchara reconfortante y completo.",
                servings = 4,
                prepMinutes = 15,
                cookMinutes = 45,
                ingredientsText = """
                    300 g de lentejas pardinas
                    1 cebolla
                    2 zanahorias
                    1 pimiento verde
                    2 dientes de ajo
                    1 cdta de pimentón dulce
                    1 l de caldo de verduras
                    2 cdas de aceite de oliva
                """.trimIndent(),
                stepsText = """
                    Pica la cebolla, el pimiento, el ajo y las zanahorias en dados pequeños.
                    Sofríe las verduras en el aceite durante 10 minutos a fuego medio.
                    Añade el pimentón, remueve 30 segundos y agrega las lentejas y el caldo.
                    Cuece a fuego suave 35-40 minutos hasta que las lentejas estén tiernas.
                """.trimIndent(),
                collectionIds = listOf(spoon),
                tagIds = listOf(veggie),
            ),
        )
        val pasta = recipe(
            25,
            RecipeEntity(
                id = "",
                title = "Espaguetis al ajillo con guindilla",
                servings = 2,
                prepMinutes = 5,
                cookMinutes = 12,
                ingredientsText = "200 g de espaguetis\n4 dientes de ajo\n1 guindilla\n4 cdas de aceite de oliva\nPerejil fresco\nSal",
                stepsText = "Cuece la pasta en abundante agua con sal durante 10 minutos.\nLamina los ajos y dóralos en el aceite con la guindilla.\nMezcla la pasta escurrida con el aceite y espolvorea perejil.",
                tagIds = listOf(quick),
                collectionIds = listOf(dinners),
            ),
        )
        recipe(
            26,
            RecipeEntity(
                id = "",
                title = "Natillas caseras",
                servings = 6,
                prepMinutes = 10,
                cookMinutes = 15,
                ingredientsText = "1 l de leche entera\n6 yemas de huevo\n150 g de azúcar\n40 g de maicena\n1 rama de canela\nPiel de 1 limón\nGalletas María",
                stepsText = "Infusiona la leche con la canela y la piel de limón durante 10 minutos.\nBate las yemas con el azúcar y la maicena.\nAñade la leche colada y cuece removiendo hasta que espese, sin que hierva.\nReparte en cuencos, coloca una galleta encima y enfría 2 horas.",
                collectionIds = listOf(baking),
                tagIds = listOf(sweet),
            ),
        )

        val today = LocalDate.now()
        val monday = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
        c.plan.add(today.toString(), "dinner", tortilla, "Tortilla de patatas", 4, id = id(31))
        c.plan.add(today.toString(), "dessert", sponge, "Bizcocho de yogur", 8, id = id(32))
        c.plan.add(today.plusDays(1).toString(), "lunch", null, "Comer en casa de los abuelos", 0, id = id(33))
        c.plan.add(today.plusDays(1).toString(), "dinner", salad, "Ensalada de garbanzos", 2, id = id(34))
        c.plan.add(monday.plusDays(7).toString(), "lunch", lentils, "Lentejas estofadas con verduras", 4, id = id(35))
        c.plan.add(today.plusDays(2).toString(), null, pasta, "Espaguetis al ajillo con guindilla", 2, id = id(36))
    }

    /**
     * Debug only (`--ez pdfSample true`): renders the sample recipe shared by the three platforms' PDF checks
     * (docs/RECIPE-PDF.md) to cacheDir/pdf. Nothing is saved: the recipe and its photo never reach the library.
     */
    suspend fun pdfSample(context: android.content.Context, c: AppContainer): java.io.File {
        val photo = java.io.File(context.cacheDir, "pdf-sample.jpg")
        val bmp = android.graphics.Bitmap.createBitmap(1200, 900, android.graphics.Bitmap.Config.ARGB_8888)
        android.graphics.Canvas(bmp).apply {
            val p = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
            drawColor(android.graphics.Color.rgb(199, 168, 128))
            p.color = android.graphics.Color.rgb(245, 242, 237); drawCircle(600f, 480f, 350f, p)
            p.color = android.graphics.Color.rgb(237, 179, 71); drawCircle(600f, 480f, 230f, p)
            p.color = android.graphics.Color.rgb(120, 150, 79); drawCircle(1075f, 155f, 75f, p)
        }
        photo.outputStream().use { bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 85, it) }
        bmp.recycle()
        val recipe = RecipeEntity(
            id = "pdf-sample",
            title = "Spanish omelette with caramelised onion",
            summary = "The classic: juicy inside, with the potatoes slowly confited in olive oil.",
            sourceUrl = "https://www.example.com/recipes/spanish-omelette",
            servings = 4,
            prepMinutes = 15,
            cookMinutes = 30,
            rating = 4,
            ingredientsText = """
                6 eggs
                700 g potatoes, thinly sliced
                1 medium onion
                250 ml extra virgin olive oil
                To serve:
                1 tsp flaky salt
                2 tbsp chopped parsley
            """.trimIndent(),
            stepsText = """
                Potatoes:
                Peel the potatoes and slice them thinly. Slice the onion into thin half-moons.
                Heat the oil in a deep frying pan over medium heat and confit the potatoes and onion for 20 minutes, until tender but not browned.
                Drain well, keeping the oil for later, and season with salt.
                Setting:
                Beat the eggs in a large bowl, add the potatoes and let them rest for 5 minutes so they soak up the egg.
                Pour into a hot non-stick pan with a spoonful of the oil, cook for 3 minutes, flip with a plate and cook 2 minutes more.
            """.trimIndent(),
            notes = "Even better the next day. For a runnier centre, cut the second side to 1 minute.",
            nutrition = "Calories: 320 kcal\nFat: 18 g\nProtein: 12 g\nCarbohydrates: 22 g",
        )
        val accent = com.panko.ui.theme.AccentPalette.of(c.preferences.accent.value).light
        return com.panko.data.RecipePdfExporter.export(
            context, recipe, photo, 1.0, com.panko.core.UnitSystem.ORIGINAL,
            accent.toArgb(),
        ).also { android.util.Log.i("PankoPdfSample", it.absolutePath) }
    }
}

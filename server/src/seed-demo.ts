/**
 * Demo library for marketing screenshots (`cli seed-demo --photos DIR`): one English-speaking account
 * (demo@panko.test) with photographed recipes, folders, tags, this week's plan, a shopping list and a
 * cooking history. Photos are read from DIR as `<key>.jpg` (see DEMO_RECIPES); a missing one is skipped.
 * Idempotent: ids are derived from names, so running it again only fills what is missing.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { toSections } from "@panko/core/domain";
import { uuidv5 } from "@panko/core/sync";
import { isPrivateHostUrl } from "./config";
import { SEED_PASSWORD } from "./seed";
import type { Services } from "./services";
import { sha256Hex } from "./util";

const NS = "3b7d1f52-9c4e-5a8b-8d2f-6e1a0c9b7f34";
export const DEMO_EMAIL = "demo@panko.test";

type Folder = "Weeknight Dinners" | "Breakfast & Brunch" | "Baking" | "Date Night";
type TagName = "Vegetarian" | "Quick" | "Spicy" | "Comfort Food" | "Healthy" | "Family Favorite";

const FOLDERS: Folder[] = ["Weeknight Dinners", "Breakfast & Brunch", "Baking", "Date Night"];
const TAGS: { name: TagName; color: string }[] = [
  { name: "Vegetarian", color: "green" },
  { name: "Quick", color: "orange" },
  { name: "Spicy", color: "red" },
  { name: "Comfort Food", color: "yellow" },
  { name: "Healthy", color: "teal" },
  { name: "Family Favorite", color: "purple" },
];

interface DemoRecipe {
  key: string;
  title: string;
  summary: string;
  servings: number;
  prep: string | null;
  cook: string | null;
  ingredients: string[];
  steps: string[];
  notes?: string;
  folders: Folder[];
  tags: TagName[];
  cuisine?: string;
  author?: string;
  nutrition?: { calories: string; proteinContent: string; carbohydrateContent: string; fatContent: string };
}

export const DEMO_RECIPES: DemoRecipe[] = [
  {
    key: "shakshuka",
    title: "Shakshuka with Feta",
    summary: "Eggs gently poached in a smoky, spiced tomato and pepper sauce. One pan, endless bread dipping.",
    servings: 4,
    prep: "PT10M",
    cook: "PT25M",
    ingredients: [
      "2 tbsp olive oil",
      "1 onion, thinly sliced",
      "1 red bell pepper, sliced",
      "3 garlic cloves, minced",
      "1 tsp ground cumin",
      "1 tsp smoked paprika",
      "½ tsp chili flakes",
      "28 oz crushed tomatoes",
      "6 eggs",
      "3 oz feta, crumbled",
      "Fresh parsley and cilantro, to serve",
      "Crusty bread, to serve",
    ],
    steps: [
      "Heat the olive oil in a large skillet over medium heat. Add the onion and pepper and cook for 8 minutes, until soft.",
      "Stir in the garlic, cumin, paprika and chili flakes and cook for 1 minute, until fragrant.",
      "Pour in the tomatoes, season with salt and pepper and simmer for 10 minutes, until slightly thickened.",
      "Make six wells in the sauce and crack an egg into each. Cover and cook for 6 minutes, until the whites are set but the yolks are still runny.",
      "Scatter over the feta and herbs and serve straight from the pan with plenty of bread.",
    ],
    notes: "Make the sauce up to two days ahead and reheat it before adding the eggs.",
    folders: ["Breakfast & Brunch"],
    tags: ["Vegetarian", "Family Favorite"],
    cuisine: "Middle Eastern",
    nutrition: { calories: "310 kcal", proteinContent: "17 g", carbohydrateContent: "21 g", fatContent: "18 g" },
  },
  {
    key: "roast-chicken",
    title: "Lemon & Herb Roast Chicken",
    summary: "Crispy skin, juicy meat and a tray of lemony potatoes underneath. The ultimate Sunday dinner.",
    servings: 6,
    prep: "PT20M",
    cook: "PT1H20M",
    ingredients: [
      "1 whole chicken (about 4 lb)",
      "2 lemons",
      "1 head of garlic, halved",
      "4 tbsp butter, softened",
      "2 tbsp fresh thyme leaves",
      "1 tbsp chopped rosemary",
      "2 lb baby potatoes, halved",
      "2 tbsp olive oil",
      "Salt and black pepper",
    ],
    steps: [
      "Preheat the oven to 425 °F. Pat the chicken dry and leave it at room temperature for 30 minutes.",
      "Mix the butter with the thyme, rosemary and the zest of one lemon. Rub it under and over the skin.",
      "Toss the potatoes with the olive oil, salt and pepper in a roasting tin. Stuff the chicken with the halved lemons and garlic and set it on top.",
      "Roast for 1 hour 20 minutes, until the juices run clear.",
      "Rest the chicken for 15 minutes before carving, and give the potatoes a final 10 minutes in the oven.",
    ],
    folders: ["Weeknight Dinners"],
    tags: ["Comfort Food", "Family Favorite"],
    cuisine: "British",
  },
  {
    key: "carbonara",
    title: "Classic Spaghetti Carbonara",
    summary: "Silky, peppery and ready in 20 minutes. No cream, just eggs, cheese and crispy guanciale.",
    servings: 4,
    prep: "PT5M",
    cook: "PT15M",
    ingredients: [
      "14 oz spaghetti",
      "5 oz guanciale or pancetta, diced",
      "3 egg yolks",
      "1 whole egg",
      "2 oz Pecorino Romano, finely grated",
      "1 oz Parmesan, finely grated",
      "1 tsp freshly ground black pepper",
    ],
    steps: [
      "Cook the spaghetti in well-salted boiling water for 10 minutes, until al dente.",
      "Meanwhile, fry the guanciale in a large pan over medium heat for 6 minutes, until golden and crisp.",
      "Whisk the yolks, the egg, both cheeses and the pepper in a bowl.",
      "Reserve a cup of pasta water, then drain the spaghetti and toss it in the pan with the guanciale, off the heat.",
      "Add the egg mixture and a splash of pasta water and toss quickly until glossy and creamy. Serve with extra cheese.",
    ],
    notes: "Keep the pan off the heat when adding the eggs, or they will scramble.",
    folders: ["Weeknight Dinners", "Date Night"],
    tags: ["Quick", "Comfort Food"],
    cuisine: "Italian",
  },
  {
    key: "pancakes",
    title: "Fluffy Blueberry Pancakes",
    summary: "Tall, tender buttermilk pancakes bursting with blueberries. Weekend mornings sorted.",
    servings: 4,
    prep: "PT10M",
    cook: "PT20M",
    ingredients: [
      "2 cups all-purpose flour",
      "2 tbsp sugar",
      "2 tsp baking powder",
      "½ tsp baking soda",
      "½ tsp salt",
      "2 cups buttermilk",
      "2 eggs",
      "3 tbsp melted butter",
      "1 cup blueberries",
      "Maple syrup, to serve",
    ],
    steps: [
      "Whisk the flour, sugar, baking powder, baking soda and salt in a large bowl.",
      "In another bowl, whisk the buttermilk, eggs and melted butter. Pour into the dry ingredients and stir until just combined.",
      "Rest the batter for 5 minutes.",
      "Ladle the batter onto a buttered griddle over medium heat, scatter with blueberries and cook for 2 minutes per side.",
      "Stack high and serve with maple syrup.",
    ],
    folders: ["Breakfast & Brunch"],
    tags: ["Vegetarian", "Family Favorite"],
    cuisine: "American",
  },
  {
    key: "green-curry",
    title: "Thai Green Curry",
    summary: "Fragrant, creamy and just spicy enough, with chicken, eggplant and Thai basil.",
    servings: 4,
    prep: "PT15M",
    cook: "PT20M",
    ingredients: [
      "1 tbsp coconut oil",
      "3 tbsp green curry paste",
      "14 oz coconut milk",
      "1 lb chicken thighs, sliced",
      "1 eggplant, cubed",
      "1 cup green beans, trimmed",
      "1 tbsp fish sauce",
      "1 tsp brown sugar",
      "1 lime",
      "1 handful Thai basil",
      "Jasmine rice, to serve",
    ],
    steps: [
      "Heat the coconut oil in a wok and fry the curry paste for 2 minutes, until fragrant.",
      "Add half the coconut milk and simmer for 3 minutes, until the oil starts to separate.",
      "Add the chicken and cook for 5 minutes, then the rest of the coconut milk, the eggplant and the beans. Simmer for 10 minutes.",
      "Season with fish sauce, sugar and lime juice, and stir in the basil.",
      "Serve with jasmine rice.",
    ],
    folders: ["Weeknight Dinners"],
    tags: ["Spicy"],
    cuisine: "Thai",
  },
  {
    key: "avocado-toast",
    title: "Avocado Toast with Jammy Eggs",
    summary: "Creamy avocado on sourdough with soft-boiled eggs, seeds and a pinch of chili.",
    servings: 2,
    prep: "PT5M",
    cook: "PT7M",
    ingredients: [
      "2 eggs",
      "2 slices sourdough bread",
      "1 ripe avocado",
      "½ lemon",
      "1 tbsp pumpkin seeds",
      "Chili flakes",
      "Flaky salt and black pepper",
    ],
    steps: [
      "Lower the eggs into boiling water and cook for 7 minutes, then cool them in ice water and peel.",
      "Toast the sourdough.",
      "Mash the avocado with the lemon juice, salt and pepper and spread it on the toast.",
      "Top with the halved eggs, the seeds and a pinch of chili flakes.",
    ],
    folders: ["Breakfast & Brunch"],
    tags: ["Vegetarian", "Quick", "Healthy"],
  },
  {
    key: "pizza",
    title: "Neapolitan Margherita Pizza",
    summary: "Blistered crust, bright tomato sauce, fresh mozzarella and basil. Pizza night, perfected.",
    servings: 2,
    prep: "PT30M",
    cook: "PT10M",
    ingredients: [
      "Dough:",
      "2 ½ cups 00 flour",
      "1 cup warm water",
      "1 tsp instant yeast",
      "1 ½ tsp salt",
      "Topping:",
      "½ cup San Marzano tomatoes, crushed",
      "4 oz fresh mozzarella, torn",
      "1 handful fresh basil",
      "1 tbsp olive oil",
    ],
    steps: [
      "Mix the flour, water, yeast and salt and knead for 10 minutes, until smooth.",
      "Cover and let the dough rise for 2 hours, then divide it into two balls.",
      "Heat the oven to its highest setting with a pizza stone inside for 45 minutes.",
      "Stretch each ball into a thin round, spread with tomatoes and top with mozzarella.",
      "Bake for 8 minutes, until the crust is blistered. Finish with basil and olive oil.",
    ],
    folders: ["Date Night"],
    tags: ["Vegetarian", "Family Favorite"],
    cuisine: "Italian",
  },
  {
    key: "cookies",
    title: "Brown Butter Chocolate Chip Cookies",
    summary: "Chewy centers, crisp edges and toffee-like brown butter in every bite.",
    servings: 24,
    prep: "PT20M",
    cook: "PT12M",
    ingredients: [
      "1 cup unsalted butter",
      "1 cup brown sugar",
      "½ cup sugar",
      "2 eggs",
      "2 tsp vanilla extract",
      "2 ¼ cups all-purpose flour",
      "1 tsp baking soda",
      "1 tsp salt",
      "10 oz dark chocolate, chopped",
      "Flaky sea salt",
    ],
    steps: [
      "Melt the butter in a saucepan and cook for 5 minutes, swirling, until nutty and golden. Let it cool for 10 minutes.",
      "Whisk the brown butter with both sugars, then beat in the eggs and vanilla.",
      "Fold in the flour, baking soda, salt and chocolate.",
      "Chill the dough for 30 minutes, then scoop onto lined trays.",
      "Bake at 350 °F for 12 minutes, sprinkle with flaky salt and cool on the tray.",
    ],
    notes: "The dough keeps for three days in the fridge and only gets better.",
    folders: ["Baking"],
    tags: ["Vegetarian", "Family Favorite"],
    author: "Grandma Rose",
  },
  {
    key: "greek-salad",
    title: "Greek Village Salad",
    summary: "Juicy tomatoes, cucumber, olives and a slab of feta. Summer on a plate.",
    servings: 4,
    prep: "PT15M",
    cook: null,
    ingredients: [
      "4 ripe tomatoes, cut into wedges",
      "1 cucumber, sliced",
      "1 green bell pepper, sliced",
      "½ red onion, thinly sliced",
      "½ cup Kalamata olives",
      "7 oz block of feta",
      "1 tsp dried oregano",
      "4 tbsp extra virgin olive oil",
      "1 tbsp red wine vinegar",
    ],
    steps: [
      "Arrange the tomatoes, cucumber, pepper, onion and olives in a wide bowl.",
      "Place the feta on top in one piece and sprinkle with oregano.",
      "Drizzle with olive oil and vinegar and season with salt and pepper.",
    ],
    folders: ["Weeknight Dinners"],
    tags: ["Vegetarian", "Quick", "Healthy"],
    cuisine: "Greek",
  },
  {
    key: "tacos",
    title: "Chipotle Chicken Street Tacos",
    summary: "Smoky charred chicken in warm corn tortillas with pickled onions, radish and lime.",
    servings: 4,
    prep: "PT20M",
    cook: "PT15M",
    ingredients: [
      "1 ½ lb chicken thighs",
      "2 chipotle peppers in adobo, minced",
      "2 garlic cloves, minced",
      "1 tsp ground cumin",
      "2 limes",
      "12 small corn tortillas",
      "½ red onion, pickled",
      "4 radishes, thinly sliced",
      "1 handful cilantro",
    ],
    steps: [
      "Marinate the chicken with the chipotle, garlic, cumin, the juice of one lime and a pinch of salt for 20 minutes.",
      "Grill or pan-fry the chicken over high heat for 6 minutes per side, until charred.",
      "Rest for 5 minutes, then chop into small pieces.",
      "Warm the tortillas and fill them with chicken, pickled onion, radish and cilantro. Serve with lime wedges.",
    ],
    folders: ["Weeknight Dinners"],
    tags: ["Spicy", "Quick"],
    cuisine: "Mexican",
  },
  {
    key: "ramen",
    title: "Weeknight Miso Ramen",
    summary: "A rich, savory miso broth with springy noodles, tender pork and scallions, in 30 minutes.",
    servings: 2,
    prep: "PT10M",
    cook: "PT20M",
    ingredients: [
      "4 cups chicken stock",
      "3 tbsp white miso",
      "1 tbsp soy sauce",
      "1 tsp sesame oil",
      "1 inch ginger, grated",
      "2 portions ramen noodles",
      "6 oz roast pork, sliced",
      "2 soft-boiled eggs",
      "2 scallions, sliced",
      "1 sheet nori",
    ],
    steps: [
      "Bring the stock to a simmer with the ginger for 10 minutes.",
      "Whisk in the miso, soy sauce and sesame oil. Keep it hot but don't let it boil.",
      "Cook the noodles for 3 minutes and divide them between two bowls.",
      "Ladle over the broth and top with pork, halved eggs, scallions and nori.",
    ],
    folders: ["Weeknight Dinners", "Date Night"],
    tags: ["Comfort Food", "Quick"],
    cuisine: "Japanese",
  },
  {
    key: "tomato-soup",
    title: "Roasted Tomato & Basil Soup",
    summary: "Slow-roasted tomatoes blended into a velvety soup. Perfect with a grilled cheese.",
    servings: 4,
    prep: "PT10M",
    cook: "PT45M",
    ingredients: [
      "2 lb ripe tomatoes, halved",
      "1 onion, quartered",
      "4 garlic cloves",
      "3 tbsp olive oil",
      "2 cups vegetable stock",
      "1 handful fresh basil",
      "¼ cup heavy cream (optional)",
    ],
    steps: [
      "Preheat the oven to 400 °F. Toss the tomatoes, onion and garlic with olive oil, salt and pepper on a tray.",
      "Roast for 35 minutes, until soft and caramelized.",
      "Tip everything into a pot with the stock and simmer for 10 minutes.",
      "Add the basil and blend until smooth. Stir in the cream and season to taste.",
    ],
    folders: ["Weeknight Dinners"],
    tags: ["Vegetarian", "Healthy", "Comfort Food"],
  },
];

/** Shopping list: [name, quantity, unit, category, checked, recipe key] */
const SHOPPING: [string, number | null, string | null, string, boolean, string | null][] = [
  ["Ripe tomatoes", 2, "lb", "produce", false, "tomato-soup"],
  ["Fresh basil", 1, "bunch", "produce", false, "tomato-soup"],
  ["Avocados", 2, null, "produce", false, "avocado-toast"],
  ["Limes", 3, null, "produce", true, "tacos"],
  ["Cilantro", 1, "bunch", "produce", false, "tacos"],
  ["Chicken thighs", 1.5, "lb", "meat", false, "tacos"],
  ["Guanciale", 5, "oz", "meat", true, "carbonara"],
  ["Eggs", 12, null, "dairy", false, null],
  ["Feta", 7, "oz", "dairy", false, "greek-salad"],
  ["Pecorino Romano", 2, "oz", "dairy", false, "carbonara"],
  ["Sourdough loaf", 1, null, "bakery", false, "avocado-toast"],
  ["Corn tortillas", 12, null, "bakery", true, "tacos"],
  ["Spaghetti", 14, "oz", "pantry", false, "carbonara"],
  ["Coconut milk", 1, "can", "pantry", false, "green-curry"],
  ["Smoked paprika", null, null, "spices", false, null],
  ["Sparkling water", 6, null, "drinks", false, null],
];

/** This week's plan, as [day offset from Monday, meal, recipe key or note] */
const PLAN: [number, "breakfast" | "lunch" | "dinner" | "dessert" | "snack", string][] = [
  [0, "dinner", "green-curry"],
  [1, "breakfast", "avocado-toast"],
  [1, "dinner", "tacos"],
  [2, "lunch", "greek-salad"],
  [2, "dinner", "carbonara"],
  [3, "dinner", "ramen"],
  [4, "dinner", "pizza"],
  [4, "dessert", "cookies"],
  [5, "breakfast", "pancakes"],
  [5, "dinner", "note:Dinner at Mia's 🎉"],
  [6, "breakfast", "shakshuka"],
  [6, "dinner", "roast-chicken"],
];

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export async function seedDemo(s: Services, opts: { photos?: string; force?: boolean } = {}): Promise<{ email: string; password: string; photos: number }> {
  if (!opts.force && !isPrivateHostUrl(s.config.publicUrl)) throw new Error("seed-demo only with a local PUBLIC_URL (use --force if you really mean it)");
  const user = s.accounts.userByEmail(DEMO_EMAIL) ?? (await s.accounts.createUser({ email: DEMO_EMAIL, name: "Alex Morgan", password: SEED_PASSWORD, locale: "en-US", units: "imperial", verified: true }));
  const space = user.personal_space_id;
  const by = { updatedBy: user.id, personalSpaceId: space };
  const id = (kind: string, name: string) => uuidv5(NS, `${space}:${kind}:${name}`);
  const t0 = Date.now();
  const fresh = (type: Parameters<typeof s.records.getRecord>[1], rid: string) => !s.records.getRecord(space, type, rid);

  FOLDERS.forEach((name, i) => {
    const rid = id("folder", name);
    if (fresh("collection", rid)) s.records.write(space, "collection", rid, { name, sortIndex: i, createdAt: t0, deleted: false }, by);
  });
  for (const tag of TAGS) {
    const rid = id("tag", tag.name);
    if (fresh("tag", rid)) s.records.write(space, "tag", rid, { name: tag.name, color: tag.color, createdAt: t0, deleted: false }, by);
  }

  let photos = 0;
  const pending: Promise<unknown>[] = [];
  DEMO_RECIPES.forEach((r, i) => {
    const rid = id("recipe", r.key);
    if (!fresh("recipe", rid)) return;
    const images: { hash: string }[] = [];
    const file = opts.photos ? join(opts.photos, `${r.key}.jpg`) : null;
    if (file && existsSync(file)) {
      const bytes = new Uint8Array(readFileSync(file));
      const hash = sha256Hex(bytes);
      // put() is async only for the write; awaited below through the promise list
      pending.push(s.blobs.put(hash, bytes, "image/jpeg").then(() => s.blobs.link(space, hash)));
      images.push({ hash });
      photos++;
    }
    // newest first in «Recent»: the list order, a few hours apart
    const createdAt = t0 - i * 5 * 3600_000;
    s.records.write(
      space,
      "recipe",
      rid,
      {
        title: r.title,
        summary: r.summary,
        language: "en",
        author: r.author ? { name: r.author } : null,
        yield: { servings: r.servings, text: null },
        prepTime: r.prep,
        cookTime: r.cook,
        ingredients: toSections(r.ingredients, "ingredients"),
        steps: toSections(r.steps, "steps"),
        notes: r.notes ?? "",
        nutrition: r.nutrition ?? null,
        images,
        cuisines: r.cuisine ? [r.cuisine] : [],
        collectionIds: r.folders.map((f) => id("folder", f)),
        tagIds: r.tags.map((t) => id("tag", t)),
        createdAt,
        deleted: false,
      },
      { ...by, now: createdAt },
    );
  });
  await Promise.all(pending);

  const recipeTitle = (key: string) => DEMO_RECIPES.find((r) => r.key === key)!.title;
  SHOPPING.forEach(([name, quantity, unit, category, isChecked, key], i) => {
    const rid = id("shopping", name);
    if (fresh("shoppingItem", rid))
      s.records.write(space, "shoppingItem", rid, { name, quantity, unit, category, isChecked, recipeId: key ? id("recipe", key) : null, recipeTitle: key ? recipeTitle(key) : null, createdAt: t0 + i, deleted: false }, by);
  });

  // this week (Monday first), recomputed on every run so the plan stays current
  const today = new Date();
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  PLAN.forEach(([offset, meal, what], i) => {
    const day = isoDay(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + offset));
    const rid = id("plan", `${day}:${meal}:${what}`);
    if (!fresh("mealPlanEntry", rid)) return;
    const note = what.startsWith("note:");
    const recipe = note ? null : DEMO_RECIPES.find((r) => r.key === what)!;
    s.records.write(
      space,
      "mealPlanEntry",
      rid,
      { day, kind: note ? "note" : "recipe", meal, recipeId: recipe ? id("recipe", recipe.key) : null, title: note ? what.slice(5) : recipe!.title, servings: recipe?.servings ?? 0, sortIndex: i, createdAt: t0, deleted: false },
      by,
    );
  });

  // a cooking history, so «Recently cooked» and the stats have something to show
  (["carbonara", "shakshuka", "green-curry", "cookies", "carbonara", "tacos", "pancakes"] as const).forEach((key, i) => {
    const rid = id("cooklog", `${key}:${i}`);
    const cookedAt = t0 - (i + 1) * 2 * 86_400_000;
    if (fresh("cookLog", rid)) s.records.write(space, "cookLog", rid, { recipeId: id("recipe", key), cookedAt, servings: null, note: "", createdAt: cookedAt, deleted: false }, by);
  });

  return { email: DEMO_EMAIL, password: SEED_PASSWORD, photos };
}

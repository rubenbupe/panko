/** MCP tools (AR §12.3): exact descriptions, JSON schemas and handlers on top of RecordStore. */
import { addGroupsToShopping, categorize, servingsFactor, shoppingItemRecipes, shoppingRecipeFields, type ShoppingGroup, type ShoppingRecipeRef, effectiveMeal, mealSectionOf, normalizeTitle, resolveMealSections, type MealSection, parseIngredient, SHOPPING_CATEGORIES, shoppingLine, shoppingText, type ExistingShoppingItem } from "@panko/core/domain";
import { normalizeDraft, normalizeUrl, recipeToRecord, recordToRecipe } from "@panko/core/recipe";
import { bundleSchema, createAjv, type PankoRecipe, type RecordType } from "@panko/core/schema";
import { feedItemStateId, uuidv7 } from "@panko/core/sync";
import { ROLE_RANK, type UserRow } from "../accounts";
import type { FeedService } from "../feeds/service";
import type { AuthInfo } from "../http";
import type { ImportService } from "../import/pipeline";
import { signedBlobUrl } from "../routes/spaces";
import type { Services } from "../services";
import { decodeCursor, encodeCursor, HttpError } from "../util";
import { t, userLang, type TextKey } from "../i18n";
import type { Scope } from "./oauth";

type Json = Record<string, any>;

export class ToolError extends Error {}

export const INSTRUCTIONS =
  'Panko is the user\'s recipe book. Recipes, folders, tags, the meal plan and the shopping list live in "spaces" (the user\'s personal book and shared household books); every tool works on the default space unless you pass space_id (see list_spaces). When the user wants to save a recipe and you can read it yourself — in this conversation, in an image or document they shared, or on a web page you can fetch with your own tools — extract it yourself into Panko Recipe JSON and call create_recipe. Use import_recipe only for content you cannot read: cooking videos, pages you cannot fetch, or files you do not have. Files on the user\'s machine (photos, or an export from another recipe app) go through create_upload: upload the bytes to the returned URL yourself (e.g. with curl) instead of putting them in a tool call. Whenever you add ingredients that come from a recipe to the shopping list — a saved recipe, a variation you adjusted together, or a recipe you just proposed and that is not saved — pass them through the recipes groups of add_to_shopping_list (recipe_id, or recipe_title for an unsaved one, plus ingredients for a subset or edited lines), never as loose items, so the list shows which recipe each item is for.';

const D = {
  list_spaces:
    "List the recipe books (spaces) this connection can access, with the user's role in each and which one is the default. Call this only when the user mentions a specific book or household, or when a tool reports a permission problem.",
  search_recipes:
    "Search the user's saved recipes by words in the title, ingredients, tags, summary or notes (accent- and case-insensitive, prefix matching on the last word). Use an empty query with filters to browse, e.g. a folder or a tag. Returns short summaries; call get_recipe for the full recipe before cooking, scaling or editing it.",
  get_recipe:
    "Get one saved recipe in full as Panko Recipe JSON: ingredients (grouped in sections, each with its text plus parsed quantity, unit and name), steps (in sections, with timers and video timestamps when known), times as ISO 8601 durations, yield, nutrition, notes, source, folders and tags. To scale, multiply the parsed quantities by desired_servings / yield.servings and keep the original units.",
  create_recipe:
    'Save a new recipe to the user\'s Panko recipe book. Use this whenever you can read the recipe yourself: text in this conversation, a photo or screenshot the user shared, a PDF or document in context, or a web page you fetched with your own web tools. Extract the recipe yourself into Panko Recipe JSON and call this tool directly — do not use import_recipe for content you can already read. Fill in every field the source supports: title, summary, yield (servings as an integer plus the original text if it is not just a number), prepTime/cookTime/totalTime as ISO 8601 durations (e.g. PT1H30M), ingredients grouped in sections (one item per ingredient, with the full line in "text" plus quantity, quantityMax for ranges, unit — one of g, kg, ml, l, cup, tbsp, tsp, oz, lb, clove, pinch, can, slice, bunch, piece, otherwise null and keep the word in the name — name, note and optional), steps grouped in sections (one action per item, no numbering or bullets), notes, nutrition, categories, cuisines, tags, source (kind "web" with the page url, "book" with title and page, "image", "text"…) and author. Keep the source\'s language and units unless the user asks you to translate or convert; Panko converts units when displaying. Do not invent quantities or steps that the source does not give. Put image URLs (http/https) of the finished dish in images; the server downloads them. For photos you have as files (not at a public URL), upload each with create_upload (kind "image") and pass the upload ids in image_upload_ids; they come before the images URLs and the first photo is the cover. Ask the user before saving if they have not asked you to save it.',
  update_recipe:
    'Change fields of a saved recipe. Pass only the top-level fields you want to replace, as Panko Recipe JSON (for example {"notes": "..."} or the full "ingredients" list with your change applied); lists such as ingredients, steps and tags are replaced as a whole, so first read the recipe with get_recipe and send the complete updated list. You can also set rating (0–5 stars) or folder_ids (the complete list of folders the recipe should be in). To add photos you have as files, upload them with create_upload (kind "image") and pass image_upload_ids: they go in front of the recipe\'s photos (of changes.images if you send it), the first one becoming the cover. To delete a recipe use delete_recipe.',
  list_folders: "List the folders of a recipe book with how many recipes each contains.",
  list_tags: "List the tags used in a recipe book with their colors and how many recipes use each.",
  plan_meal:
    'Add a recipe or a free-text note to the meal plan on a given day, optionally in a meal section (list_meal_sections gives the space\'s sections; pass its meal value or its name). Give recipe_id for a saved recipe (find it with search_recipes) or note for anything else ("Eating out"). Dates are the user\'s local calendar dates in YYYY-MM-DD.',
  get_plan: "Get the meal plan between two dates (inclusive, at most 31 days), grouped by day and in the order of the meal sections (meal_name is the section's name; null = no section).",
  list_meal_sections: "List the meal plan's sections (breakfast, lunch… as the household named and ordered them). Use their meal value with plan_meal and update_plan_entry.",
  add_to_shopping_list:
    'Add items to the shopping list. Each item remembers which recipes it is for and the apps show those recipe names under it, so ALWAYS attribute ingredients that come from a recipe: pass one group per recipe in recipes. A group with recipe_id and no ingredients adds all of that saved recipe\'s ingredients scaled to servings; with ingredients it adds only those lines (a subset the user chose, or lines you changed, e.g. a substitution or another quantity), still attributed to the recipe; with recipe_title and no recipe_id it is a recipe that is not saved (one you proposed, or a variation with a new name) and ingredients is required. Several recipes go in one call, one group each. Use items only for loose lines that belong to no recipe, like "2 lemons" or "kitchen paper". Lines are free text like "200 g flour". An ingredient that matches an unchecked item already on the list (same name and unit) is merged into it: quantities are added and the recipe is added to that item\'s recipes.',
  get_shopping_list:
    "Get the shopping list grouped by supermarket aisle in store order. Checked (already bought) items are left out unless include_checked is true.",
  import_recipe:
    'Start a server-side import for content you cannot read yourself, and save the result to the recipe book. Use it only for: (1) public cooking videos on YouTube — Gemini watches the video from its link and the thumbnail becomes the cover photo (TikTok and Instagram videos cannot be imported here: tell the user to share them to the Panko mobile app); (2) web pages you cannot fetch with your own tools. Do NOT use it for recipes in this conversation, images, PDFs or pages you already have — extract those yourself and call create_recipe. The import runs in the background (seconds for web pages, up to a few minutes for videos): call get_import_status with the returned job_id about every 10 seconds until status is "done" or "failed", and tell the user it is in progress meanwhile. Pass hint to say which recipe you mean when the source has several.',
  duplicate_recipe:
    'Make a copy of a saved recipe (same ingredients, steps, photos, folders and tags) titled "<title> (copy)", for example to create a variation without changing the original. Returns the new recipe id; change it afterwards with update_recipe.',
  delete_recipe:
    "Move one or more saved recipes to the trash (they disappear from the recipe book on every device). Use this only when the user explicitly asks to delete those recipes; confirm which ones first if there is any doubt.",
  organize_recipes:
    "Add recipes to folders or tags, or take them out, without touching their other folders and tags (several recipes at once). Folders are given by id (see list_folders); tags by name, and missing tags are created. To replace a recipe's whole folder list use update_recipe with folder_ids.",
  create_folder: "Create a folder in a recipe book. If a folder with the same name already exists, it is returned instead of creating a duplicate.",
  rename_folder: "Rename a folder of a recipe book.",
  delete_folder:
    "Delete a folder. The recipes in it are kept (they are only taken out of the folder). Use this only when the user explicitly asks to delete that folder.",
  create_tag:
    "Create a tag with a color. If a tag with the same name already exists, it is returned instead of creating a duplicate. To tag recipes, use organize_recipes or update_recipe.",
  update_tag: "Rename a tag or change its color.",
  delete_tag:
    "Delete a tag and remove it from every recipe that has it (the recipes are kept). Use this only when the user explicitly asks to delete that tag.",
  update_plan_entry:
    "Change an entry of the meal plan (entry_id from get_plan): move it to another day or meal section (meal from list_meal_sections or the section's name; null = no section), change its servings, replace its recipe with recipe_id, or change the text of a note.",
  remove_from_plan: "Remove entries from the meal plan (entry_id from get_plan). Use this only when the user explicitly asks to remove them.",
  check_shopping_items:
    "Mark shopping list items as bought (checked: true, the default) or as still to buy (checked: false). item_id comes from get_shopping_list.",
  edit_shopping_item:
    'Change a shopping list item: replace its text with a new line like "300 g flour" (parsed into quantity, unit and name) and/or move it to another supermarket aisle.',
  remove_shopping_items:
    'Remove items from the shopping list: the given item_ids, every checked (bought) item with which: "checked", or the whole list with which: "all". Use this only when the user explicitly asks to remove or clear them.',
  log_cooked:
    "Record that the user cooked a saved recipe (it shows up in the recipe's cooking history in the apps). Defaults to today; pass the servings cooked if known.",
  get_cook_history:
    "Get when recipes were cooked, newest first: the whole recipe book, or one recipe with recipe_id. Useful to suggest something not cooked in a while.",
  get_recipe_history:
    "List the saved versions of a recipe (every edit, with who made it, when and which fields changed), newest first. Pass revision_id to get that version in full as Panko Recipe JSON, to show the user what changed or before restoring it.",
  restore_recipe_version:
    "Bring a recipe back to an earlier version (revision_id from get_recipe_history). The current content is kept in the history, so this can be undone. Use it only when the user asks to restore or undo changes.",
  list_feeds: "List the recipe blogs and sites (RSS/Atom feeds) the recipe book follows in Discover.",
  follow_feed:
    "Follow a recipe blog or site in Discover. Pass the address of the blog or of its RSS/Atom feed; the server finds the feed. New posts then appear in list_feed_items and in the apps.",
  unfollow_feed: "Stop following a blog or site in Discover (feed_id from list_feeds). Use this only when the user explicitly asks.",
  list_feed_items:
    "List the latest posts of the followed blogs (Discover), newest first. By default hidden posts are left out; state can ask for unread, saved or hidden posts. To keep a post as a recipe use save_feed_item.",
  mark_feed_items: "Mark Discover posts (item_id from list_feed_items) as read or unread, or hide them or show them again.",
  save_feed_item:
    "Save a Discover post (item_id from list_feed_items) to the recipe book: the server imports the recipe from the post's page and marks the post as saved. The import runs in the background: call get_import_status with the returned job_id about every 10 seconds until it is done or failed.",
  create_upload:
    'Get a one-time URL to upload a file from the user\'s machine to Panko, so the bytes never go through a tool call. Give the kind ("image" for a recipe photo: JPEG, PNG, WebP or HEIC up to 15 MB; "archive" for an export from another recipe app: a .zip, or a single exported recipe file), its exact content_type and size in bytes. Then send the file with an HTTP PUT to put_url with the returned headers, for example: curl --fail -X PUT -H "Content-Type: <content_type>" --data-binary @<file> "<put_url>". The URL expires after 15 minutes and accepts exactly that size and type. Afterwards pass upload_id to create_recipe or update_recipe (image_upload_ids) or to import_archive. Uploads not used within a day are deleted.',
  import_archive:
    "Import a recipe export from another app (Crouton, Paprika, Mela, Mealie, Recipe Keeper or schema.org files) that you uploaded with create_upload (kind \"archive\"). The server reads the whole export with Panko's own importers, keeping photos, tags, creation dates and, where the app has them, ratings; recipes already in the book (same source URL or same title) are skipped and nothing is overwritten. Use this instead of create_recipe one by one whenever the user has an export file. It runs in the background: call get_import_status with the returned job_id about every 10 seconds until status is \"done\" or \"failed\", then tell the user how many recipes were imported, skipped and failed. Exports above the server's size limit can be split into several zip files and imported one after another.",
  get_import_status:
    "Check an import started with import_recipe, save_feed_item or import_archive. While status is queued, downloading, transcribing or extracting, wait about 10 seconds and call again. When done, returns the saved recipe id (or the draft recipe if save was false); when failed, returns the reason — if the content was not a recipe or could not be read, tell the user. For import_archive, progress counts the recipes read so far and, when done, summary gives how many were imported, skipped and failed.",
} as const;

export type ToolName = keyof typeof D;

const S = { type: "string" } as const;
const SPACE = { space_id: S };
const obj = (properties: Json, required: string[] = [], extra: Json = {}) => ({ type: "object", ...(required.length ? { required } : {}), additionalProperties: false, properties, ...extra });

let recipeSchemaCache: Json | null = null;
function recipeSchema(): Json {
  return (recipeSchemaCache ??= bundleSchema("panko-recipe.schema.json") as Json);
}

const FEED = { type: "object", required: ["feed_id", "url", "title", "status"], properties: { feed_id: S, url: S, title: S, site_url: { type: ["string", "null"] }, status: { enum: ["pending", "ok", "error"] } } };
const SHOPPING_RECIPES = { type: "array", items: { type: "object", required: ["recipe_id", "title"], properties: { recipe_id: { type: ["string", "null"] }, title: S } } };
const SHOPPING_LINE = { type: "object", required: ["item_id", "name", "aisle", "display", "recipes"], properties: { item_id: S, name: S, quantity: { type: ["number", "null"] }, unit: { type: ["string", "null"] }, aisle: S, display: S, recipes: SHOPPING_RECIPES } };

export interface ToolDef {
  name: ToolName;
  description: string;
  scopes: Scope[];
  inputSchema: Json;
  outputSchema: Json;
  annotations: Json;
}

const READ = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const WRITE_OPEN = { ...WRITE, openWorldHint: true };
const IDEMPOTENT = { ...WRITE, idempotentHint: true };
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

const DATE = { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" } as const;
const MEAL_ARG = { type: "string", minLength: 1, maxLength: 100, description: "Meal section: its meal value from list_meal_sections (breakfast, lunch, dinner, dessert, snack or a custom section's id) or its name." } as const;
/** default names of the built-in meal sections (title null = the default name, ARCHITECTURE §4.5) */
const MEAL_NAMES: Record<string, string> = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", dessert: "Dessert", snack: "Snack" };
const TAG_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink", "gray"] as const;
const AISLES = SHOPPING_CATEGORIES.map((c) => c.id);
const IDS = (max: number, description?: string) => ({ type: "array", items: S, minItems: 1, maxItems: max, uniqueItems: true, ...(description ? { description } : {}) });
const FOLDER = { type: "object", required: ["id", "name"], properties: { id: S, name: S } };
const TAG = { type: "object", required: ["id", "name", "color"], properties: { id: S, name: S, color: S } };
const UPLOAD_IDS = { type: "array", items: S, minItems: 1, maxItems: 20, uniqueItems: true, description: 'Photos uploaded with create_upload (kind "image"), in order; the first is the cover.' };
const ITEM_STATE = { read: { type: "boolean" }, saved: { type: "boolean" }, hidden: { type: "boolean" } };

export function toolDefs(): ToolDef[] {
  const R = recipeSchema();
  const recipeNoRequired = { ...R, required: undefined, description: "Top-level Panko Recipe JSON fields to replace (any subset; same schema as create_recipe's recipe, nothing required)." };
  delete (recipeNoRequired as Json).required;
  return [
    {
      name: "list_spaces",
      description: D.list_spaces,
      scopes: ["recipes:read"],
      annotations: { ...READ, title: "List recipe books" },
      inputSchema: obj({}),
      outputSchema: { type: "object", required: ["spaces"], properties: { spaces: { type: "array", items: { type: "object", required: ["id", "name", "role", "is_default"], properties: { id: S, name: S, role: { enum: ["owner", "editor", "viewer"] }, is_default: { type: "boolean" } } } } } },
    },
    {
      name: "search_recipes",
      description: D.search_recipes,
      scopes: ["recipes:read"],
      annotations: { ...READ, title: "Search recipes" },
      inputSchema: obj({
        query: { type: "string", maxLength: 200, description: "Words to search for. Empty string to browse." },
        folder_id: { type: "string", description: "Only recipes in this folder (see list_folders)." },
        tag: { type: "string", description: "Only recipes with this tag name." },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
        cursor: { type: "string", description: "next_cursor from a previous call." },
        ...SPACE,
      }),
      outputSchema: {
        type: "object",
        required: ["recipes", "next_cursor"],
        properties: {
          recipes: {
            type: "array",
            items: {
              type: "object",
              required: ["id", "title"],
              properties: {
                id: S,
                title: S,
                summary: S,
                total_time: { type: ["string", "null"], description: "ISO 8601 duration" },
                servings: { type: ["integer", "null"] },
                folders: { type: "array", items: S },
                tags: { type: "array", items: S },
                recipe_url: S,
              },
            },
          },
          next_cursor: { type: ["string", "null"] },
        },
      },
    },
    {
      name: "get_recipe",
      description: D.get_recipe,
      scopes: ["recipes:read"],
      annotations: { ...READ, title: "Get recipe" },
      inputSchema: obj({ recipe_id: S, ...SPACE }, ["recipe_id"]),
      outputSchema: {
        type: "object",
        required: ["recipe", "folders", "recipe_url"],
        properties: {
          recipe: { $ref: "#/$defs/PankoRecipe" },
          folders: { type: "array", items: { type: "object", properties: { id: S, name: S } } },
          rating: { type: "integer" },
          recipe_url: S,
        },
        $defs: { PankoRecipe: R },
      },
    },
    {
      name: "create_recipe",
      description: D.create_recipe,
      scopes: ["recipes:write"],
      annotations: { ...WRITE_OPEN, title: "Save recipe" },
      inputSchema: obj(
        {
          recipe: { $ref: "#/$defs/PankoRecipe" },
          folder_ids: { type: "array", items: S, description: "Folders to put the recipe in (see list_folders)." },
          image_upload_ids: UPLOAD_IDS,
          ...SPACE,
        },
        ["recipe"],
        { $defs: { PankoRecipe: R } },
      ),
      outputSchema: { type: "object", required: ["recipe_id", "recipe_url", "warnings"], properties: { recipe_id: S, recipe_url: S, warnings: { type: "array", items: S, description: "e.g. an image that could not be downloaded" } } },
    },
    {
      name: "update_recipe",
      description: D.update_recipe,
      scopes: ["recipes:write"],
      annotations: { ...WRITE, title: "Update recipe" },
      inputSchema: obj(
        {
          recipe_id: S,
          changes: { type: "object", description: "Top-level Panko Recipe JSON fields to replace (any subset; same schema as create_recipe's recipe, nothing required)." },
          folder_ids: { type: "array", items: S },
          rating: { type: "integer", minimum: 0, maximum: 5 },
          image_upload_ids: UPLOAD_IDS,
          ...SPACE,
        },
        ["recipe_id"],
      ),
      outputSchema: { type: "object", required: ["recipe_id", "updated_fields", "recipe_url"], properties: { recipe_id: S, updated_fields: { type: "array", items: S }, recipe_url: S } },
    },
    {
      name: "list_folders",
      description: D.list_folders,
      scopes: ["recipes:read"],
      annotations: { ...READ, title: "List folders" },
      inputSchema: obj({ ...SPACE }),
      outputSchema: { type: "object", required: ["folders"], properties: { folders: { type: "array", items: { type: "object", required: ["id", "name", "recipe_count"], properties: { id: S, name: S, recipe_count: { type: "integer" } } } } } },
    },
    {
      name: "list_tags",
      description: D.list_tags,
      scopes: ["recipes:read"],
      annotations: { ...READ, title: "List tags" },
      inputSchema: obj({ ...SPACE }),
      outputSchema: { type: "object", required: ["tags"], properties: { tags: { type: "array", items: { type: "object", required: ["id", "name", "color", "recipe_count"], properties: { id: S, name: S, color: S, recipe_count: { type: "integer" } } } } } },
    },
    {
      name: "plan_meal",
      description: D.plan_meal,
      scopes: ["plan:write"],
      annotations: { ...WRITE, title: "Add to meal plan" },
      inputSchema: obj(
        {
          date: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
          recipe_id: S,
          note: { type: "string", maxLength: 1000 },
          meal: MEAL_ARG,
          servings: { type: "integer", minimum: 1, maximum: 1000 },
          ...SPACE,
        },
        ["date"],
        { oneOf: [{ required: ["recipe_id"] }, { required: ["note"] }] },
      ),
      outputSchema: { type: "object", required: ["entry_id", "date", "title"], properties: { entry_id: S, date: S, meal: { type: ["string", "null"] }, meal_name: { type: ["string", "null"] }, title: S } },
    },
    {
      name: "get_plan",
      description: D.get_plan,
      scopes: ["plan:read"],
      annotations: { ...READ, title: "Get meal plan" },
      inputSchema: obj({ start_date: S, end_date: S, ...SPACE }, ["start_date", "end_date"]),
      outputSchema: {
        type: "object",
        required: ["days"],
        properties: {
          days: {
            type: "array",
            items: {
              type: "object",
              required: ["date", "entries"],
              properties: {
                date: S,
                entries: {
                  type: "array",
                  items: { type: "object", required: ["entry_id", "kind", "title"], properties: { entry_id: S, kind: { enum: ["recipe", "note"] }, meal: { type: ["string", "null"] }, meal_name: { type: ["string", "null"] }, recipe_id: { type: ["string", "null"] }, title: S, servings: { type: ["integer", "null"] } } },
                },
              },
            },
          },
        },
      },
    },
    {
      name: "list_meal_sections",
      description: D.list_meal_sections,
      scopes: ["plan:read"],
      annotations: { ...READ, title: "List meal sections" },
      inputSchema: obj({ ...SPACE }),
      outputSchema: {
        type: "object",
        required: ["sections"],
        properties: { sections: { type: "array", items: { type: "object", required: ["meal", "name", "builtin"], properties: { meal: S, name: S, builtin: { type: "boolean" } } } } },
      },
    },
    {
      name: "add_to_shopping_list",
      description: D.add_to_shopping_list,
      scopes: ["shopping:write"],
      annotations: { ...WRITE, title: "Add to shopping list" },
      inputSchema: obj(
        {
          recipes: {
            type: "array",
            minItems: 1,
            maxItems: 30,
            description: "One group per recipe the ingredients come from.",
            items: {
              type: "object",
              additionalProperties: false,
              anyOf: [{ required: ["recipe_id"] }, { required: ["recipe_title", "ingredients"] }],
              properties: {
                recipe_id: { type: "string", description: "A saved recipe (from search_recipes or get_recipe)." },
                recipe_title: { type: "string", minLength: 1, maxLength: 300, description: "Name shown on the list. Required for a recipe that is not saved; with recipe_id it replaces the saved title (e.g. \"Cheesecake (gluten-free)\")." },
                servings: { type: "integer", minimum: 1, maximum: 1000, description: "Scale the recipe's ingredients to these servings (saved recipes only)." },
                ingredients: { type: "array", minItems: 1, maxItems: 100, items: { type: "string", minLength: 1, maxLength: 300 }, description: "Only these lines (chosen or edited), as free text like \"200 g flour\". Leave out to add every ingredient of recipe_id." },
              },
            },
          },
          items: { type: "array", items: { type: "string", minLength: 1, maxLength: 300 }, maxItems: 100, description: "Loose lines that belong to no recipe." },
          recipe_id: { type: "string", description: "Deprecated: use recipes. Adds all of a saved recipe's ingredients (and items, attributed to it)." },
          servings: { type: "integer", minimum: 1, maximum: 1000, description: "Deprecated: goes with recipe_id." },
          ...SPACE,
        },
        [],
        { anyOf: [{ required: ["recipes"] }, { required: ["recipe_id"] }, { required: ["items"] }] },
      ),
      outputSchema: { type: "object", required: ["added", "merged"], properties: { added: { type: "array", items: { $ref: "#/$defs/ShoppingLine" } }, merged: { type: "array", items: { $ref: "#/$defs/ShoppingLine" } } }, $defs: { ShoppingLine: SHOPPING_LINE } },
    },
    {
      name: "get_shopping_list",
      description: D.get_shopping_list,
      scopes: ["shopping:read"],
      annotations: { ...READ, title: "Get shopping list" },
      inputSchema: obj({ include_checked: { type: "boolean", default: false }, ...SPACE }),
      outputSchema: {
        type: "object",
        required: ["aisles", "text"],
        properties: {
          aisles: {
            type: "array",
            items: {
              type: "object",
              required: ["aisle", "title", "items"],
              properties: {
                aisle: S,
                title: S,
                items: { type: "array", items: { type: "object", required: ["item_id", "name", "display", "is_checked"], properties: { item_id: S, name: S, quantity: { type: ["number", "null"] }, unit: { type: ["string", "null"] }, display: S, is_checked: { type: "boolean" }, recipes: SHOPPING_RECIPES, recipe_title: { type: ["string", "null"] } } } },
              },
            },
          },
          text: S,
        },
      },
    },
    {
      name: "duplicate_recipe",
      description: D.duplicate_recipe,
      scopes: ["recipes:write"],
      annotations: { ...WRITE, title: "Duplicate recipe" },
      inputSchema: obj({ recipe_id: S, ...SPACE }, ["recipe_id"]),
      outputSchema: { type: "object", required: ["recipe_id", "title", "recipe_url"], properties: { recipe_id: S, title: S, recipe_url: S } },
    },
    {
      name: "delete_recipe",
      description: D.delete_recipe,
      scopes: ["recipes:write"],
      annotations: { ...DESTRUCTIVE, title: "Delete recipes" },
      inputSchema: obj({ recipe_ids: IDS(100), ...SPACE }, ["recipe_ids"]),
      outputSchema: { type: "object", required: ["deleted"], properties: { deleted: { type: "array", items: { type: "object", required: ["recipe_id", "title"], properties: { recipe_id: S, title: S } } } } },
    },
    {
      name: "organize_recipes",
      description: D.organize_recipes,
      scopes: ["recipes:write"],
      annotations: { ...IDEMPOTENT, title: "Organize recipes in folders and tags" },
      inputSchema: obj(
        {
          recipe_ids: IDS(100),
          add_folder_ids: { type: "array", items: S, maxItems: 50 },
          remove_folder_ids: { type: "array", items: S, maxItems: 50 },
          add_tags: { type: "array", items: { type: "string", minLength: 1, maxLength: 60 }, maxItems: 50, description: "Tag names; missing tags are created." },
          remove_tags: { type: "array", items: { type: "string", minLength: 1, maxLength: 60 }, maxItems: 50, description: "Tag names." },
          ...SPACE,
        },
        ["recipe_ids"],
        { anyOf: [{ required: ["add_folder_ids"] }, { required: ["remove_folder_ids"] }, { required: ["add_tags"] }, { required: ["remove_tags"] }] },
      ),
      outputSchema: { type: "object", required: ["updated_recipe_ids"], properties: { updated_recipe_ids: { type: "array", items: S }, created_tags: { type: "array", items: S } } },
    },
    {
      name: "create_folder",
      description: D.create_folder,
      scopes: ["recipes:write"],
      annotations: { ...IDEMPOTENT, title: "Create folder" },
      inputSchema: obj({ name: { type: "string", minLength: 1, maxLength: 100 }, ...SPACE }, ["name"]),
      outputSchema: { type: "object", required: ["folder", "created"], properties: { folder: FOLDER, created: { type: "boolean" } } },
    },
    {
      name: "rename_folder",
      description: D.rename_folder,
      scopes: ["recipes:write"],
      annotations: { ...IDEMPOTENT, title: "Rename folder" },
      inputSchema: obj({ folder_id: S, name: { type: "string", minLength: 1, maxLength: 100 }, ...SPACE }, ["folder_id", "name"]),
      outputSchema: { type: "object", required: ["folder"], properties: { folder: FOLDER } },
    },
    {
      name: "delete_folder",
      description: D.delete_folder,
      scopes: ["recipes:write"],
      annotations: { ...DESTRUCTIVE, title: "Delete folder" },
      inputSchema: obj({ folder_id: S, ...SPACE }, ["folder_id"]),
      outputSchema: { type: "object", required: ["folder_id", "recipes_updated"], properties: { folder_id: S, recipes_updated: { type: "integer" } } },
    },
    {
      name: "create_tag",
      description: D.create_tag,
      scopes: ["recipes:write"],
      annotations: { ...IDEMPOTENT, title: "Create tag" },
      inputSchema: obj({ name: { type: "string", minLength: 1, maxLength: 60 }, color: { enum: [...TAG_COLORS], default: "blue" }, ...SPACE }, ["name"]),
      outputSchema: { type: "object", required: ["tag", "created"], properties: { tag: TAG, created: { type: "boolean" } } },
    },
    {
      name: "update_tag",
      description: D.update_tag,
      scopes: ["recipes:write"],
      annotations: { ...IDEMPOTENT, title: "Update tag" },
      inputSchema: obj({ tag_id: S, name: { type: "string", minLength: 1, maxLength: 60 }, color: { enum: [...TAG_COLORS] }, ...SPACE }, ["tag_id"], { anyOf: [{ required: ["name"] }, { required: ["color"] }] }),
      outputSchema: { type: "object", required: ["tag"], properties: { tag: TAG } },
    },
    {
      name: "delete_tag",
      description: D.delete_tag,
      scopes: ["recipes:write"],
      annotations: { ...DESTRUCTIVE, title: "Delete tag" },
      inputSchema: obj({ tag_id: S, ...SPACE }, ["tag_id"]),
      outputSchema: { type: "object", required: ["tag_id", "recipes_updated"], properties: { tag_id: S, recipes_updated: { type: "integer" } } },
    },
    {
      name: "update_plan_entry",
      description: D.update_plan_entry,
      scopes: ["plan:write"],
      annotations: { ...IDEMPOTENT, title: "Change meal plan entry" },
      inputSchema: obj(
        {
          entry_id: S,
          date: DATE,
          meal: { ...MEAL_ARG, type: ["string", "null"], description: "Meal section (meal value from list_meal_sections, or its name); null = no section." },
          servings: { type: "integer", minimum: 1, maximum: 1000 },
          recipe_id: { type: "string", description: "Replace the entry with this saved recipe." },
          note: { type: "string", minLength: 1, maxLength: 1000, description: "New text of a note entry." },
          ...SPACE,
        },
        ["entry_id"],
        { anyOf: [{ required: ["date"] }, { required: ["meal"] }, { required: ["servings"] }, { required: ["recipe_id"] }, { required: ["note"] }] },
      ),
      outputSchema: { type: "object", required: ["entry_id", "date", "kind", "title"], properties: { entry_id: S, date: S, meal: { type: ["string", "null"] }, meal_name: { type: ["string", "null"] }, kind: { enum: ["recipe", "note"] }, recipe_id: { type: ["string", "null"] }, title: S, servings: { type: ["integer", "null"] } } },
    },
    {
      name: "remove_from_plan",
      description: D.remove_from_plan,
      scopes: ["plan:write"],
      annotations: { ...DESTRUCTIVE, title: "Remove from meal plan" },
      inputSchema: obj({ entry_ids: IDS(100), ...SPACE }, ["entry_ids"]),
      outputSchema: { type: "object", required: ["removed"], properties: { removed: { type: "array", items: S } } },
    },
    {
      name: "check_shopping_items",
      description: D.check_shopping_items,
      scopes: ["shopping:write"],
      annotations: { ...IDEMPOTENT, title: "Check off shopping items" },
      inputSchema: obj({ item_ids: IDS(200), checked: { type: "boolean", default: true }, ...SPACE }, ["item_ids"]),
      outputSchema: { type: "object", required: ["updated"], properties: { updated: { type: "array", items: S } } },
    },
    {
      name: "edit_shopping_item",
      description: D.edit_shopping_item,
      scopes: ["shopping:write"],
      annotations: { ...IDEMPOTENT, title: "Edit shopping item" },
      inputSchema: obj({ item_id: S, text: { type: "string", minLength: 1, maxLength: 300 }, aisle: { enum: AISLES }, ...SPACE }, ["item_id"], { anyOf: [{ required: ["text"] }, { required: ["aisle"] }] }),
      outputSchema: SHOPPING_LINE,
    },
    {
      name: "remove_shopping_items",
      description: D.remove_shopping_items,
      scopes: ["shopping:write"],
      annotations: { ...DESTRUCTIVE, title: "Remove shopping items" },
      inputSchema: obj({ item_ids: IDS(200), which: { enum: ["checked", "all"] }, ...SPACE }, [], { oneOf: [{ required: ["item_ids"] }, { required: ["which"] }] }),
      outputSchema: { type: "object", required: ["removed"], properties: { removed: { type: "array", items: S } } },
    },
    {
      name: "log_cooked",
      description: D.log_cooked,
      scopes: ["recipes:write"],
      annotations: { ...WRITE, title: "Log a cooked recipe" },
      inputSchema: obj(
        {
          recipe_id: S,
          date: { ...DATE, description: "Day it was cooked (YYYY-MM-DD, the user's local date). Defaults to now." },
          servings: { type: "integer", minimum: 1, maximum: 1000 },
          note: { type: "string", maxLength: 2000 },
          ...SPACE,
        },
        ["recipe_id"],
      ),
      outputSchema: { type: "object", required: ["log_id", "recipe_id", "cooked_at"], properties: { log_id: S, recipe_id: S, cooked_at: S } },
    },
    {
      name: "get_cook_history",
      description: D.get_cook_history,
      scopes: ["recipes:read"],
      annotations: { ...READ, title: "Get cooking history" },
      inputSchema: obj({ recipe_id: S, limit: { type: "integer", minimum: 1, maximum: 100, default: 30 }, ...SPACE }),
      outputSchema: {
        type: "object",
        required: ["entries"],
        properties: {
          entries: {
            type: "array",
            items: { type: "object", required: ["log_id", "recipe_id", "recipe_title", "cooked_at"], properties: { log_id: S, recipe_id: S, recipe_title: { type: ["string", "null"] }, cooked_at: { type: "string", description: "ISO 8601 date-time (UTC)" }, servings: { type: ["integer", "null"] }, note: S } },
          },
        },
      },
    },
    {
      name: "get_recipe_history",
      description: D.get_recipe_history,
      scopes: ["recipes:read"],
      annotations: { ...READ, title: "Get recipe history" },
      inputSchema: obj({ recipe_id: S, revision_id: S, limit: { type: "integer", minimum: 1, maximum: 100, default: 20 }, cursor: { type: "string", description: "next_cursor from a previous call." }, ...SPACE }, ["recipe_id"]),
      outputSchema: {
        type: "object",
        required: ["revisions", "next_cursor"],
        properties: {
          revisions: { type: "array", items: { $ref: "#/$defs/Revision" } },
          next_cursor: { type: ["string", "null"] },
          version: {
            type: "object",
            description: "Only with revision_id.",
            properties: { revision: { $ref: "#/$defs/Revision" }, before: { type: "object" }, after: { type: "object" }, recipe: { $ref: "#/$defs/PankoRecipe" } },
          },
        },
        $defs: {
          Revision: {
            type: "object",
            required: ["revision_id", "at", "changed"],
            properties: {
              revision_id: S,
              at: { type: "string", description: "ISO 8601 date-time (UTC) of the last edit in this version" },
              user_name: { type: ["string", "null"] },
              device_name: { type: ["string", "null"] },
              changed: { type: "array", items: S, description: 'Changed fields, or "created", "deleted", "restored".' },
              restored_from: { type: ["string", "null"] },
            },
          },
          PankoRecipe: R,
        },
      },
    },
    {
      name: "restore_recipe_version",
      description: D.restore_recipe_version,
      scopes: ["recipes:write"],
      annotations: { ...IDEMPOTENT, title: "Restore recipe version" },
      inputSchema: obj({ recipe_id: S, revision_id: S, ...SPACE }, ["recipe_id", "revision_id"]),
      outputSchema: { type: "object", required: ["recipe_id", "restored_fields", "recipe_url"], properties: { recipe_id: S, restored_fields: { type: "array", items: S }, recipe_url: S } },
    },
    {
      name: "list_feeds",
      description: D.list_feeds,
      scopes: ["recipes:read"],
      annotations: { ...READ, title: "List followed blogs" },
      inputSchema: obj({ ...SPACE }),
      outputSchema: { type: "object", required: ["feeds"], properties: { feeds: { type: "array", items: { $ref: "#/$defs/Feed" } } }, $defs: { Feed: FEED } },
    },
    {
      name: "follow_feed",
      description: D.follow_feed,
      scopes: ["recipes:write"],
      annotations: { ...WRITE_OPEN, idempotentHint: true, title: "Follow a blog" },
      inputSchema: obj({ url: { type: "string", minLength: 1, maxLength: 2000 }, title: { type: "string", maxLength: 300 }, ...SPACE }, ["url"]),
      outputSchema: { type: "object", required: ["feed", "already_following"], properties: { feed: { $ref: "#/$defs/Feed" }, already_following: { type: "boolean" } }, $defs: { Feed: FEED } },
    },
    {
      name: "unfollow_feed",
      description: D.unfollow_feed,
      scopes: ["recipes:write"],
      annotations: { ...DESTRUCTIVE, title: "Unfollow a blog" },
      inputSchema: obj({ feed_id: S, ...SPACE }, ["feed_id"]),
      outputSchema: { type: "object", required: ["feed_id"], properties: { feed_id: S } },
    },
    {
      name: "list_feed_items",
      description: D.list_feed_items,
      scopes: ["recipes:read"],
      annotations: { ...READ, title: "List blog posts" },
      inputSchema: obj({
        feed_id: { type: "string", description: "Only posts of this followed blog (see list_feeds)." },
        state: { enum: ["visible", "unread", "saved", "hidden"], default: "visible" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
        cursor: { type: "string", description: "next_cursor from a previous call." },
        ...SPACE,
      }),
      outputSchema: {
        type: "object",
        required: ["items", "next_cursor"],
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              required: ["item_id", "feed_id", "title", "url"],
              properties: { item_id: S, feed_id: S, feed_title: S, title: S, summary: S, url: { type: ["string", "null"] }, image_url: { type: ["string", "null"] }, published_at: { type: ["string", "null"] }, ...ITEM_STATE },
            },
          },
          next_cursor: { type: ["string", "null"] },
        },
      },
    },
    {
      name: "mark_feed_items",
      description: D.mark_feed_items,
      scopes: ["recipes:write"],
      annotations: { ...IDEMPOTENT, title: "Mark blog posts" },
      inputSchema: obj({ item_ids: IDS(100), read: { type: "boolean" }, hidden: { type: "boolean" } }, ["item_ids"], { anyOf: [{ required: ["read"] }, { required: ["hidden"] }] }),
      outputSchema: { type: "object", required: ["items"], properties: { items: { type: "array", items: { type: "object", required: ["item_id"], properties: { item_id: S, ...ITEM_STATE } } } } },
    },
    {
      name: "save_feed_item",
      description: D.save_feed_item,
      scopes: ["import", "recipes:write"],
      annotations: { ...WRITE_OPEN, title: "Save a blog post as a recipe" },
      inputSchema: obj({ item_id: S, folder_ids: { type: "array", items: S }, ...SPACE }, ["item_id"]),
      outputSchema: { type: "object", required: ["job_id", "status"], properties: { job_id: S, status: S, cached: { type: "boolean" }, estimated_seconds: { type: "integer" } } },
    },
    {
      name: "import_recipe",
      description: D.import_recipe,
      scopes: ["import"],
      annotations: { ...WRITE_OPEN, title: "Import recipe from a video or page" },
      inputSchema: obj(
        {
          url: { type: "string", maxLength: 2000 },
          hint: { type: "string", maxLength: 500 },
          locale: { type: "string", maxLength: 35, description: "BCP 47 language for the extracted recipe (e.g. es-ES). Defaults to the user's account language. The recipe is translated into it if the source is in another language." },
          units: { enum: ["metric", "imperial"], description: "Measurement system for the extracted recipe. Defaults to the user's account setting. Quantities, temperatures and pan sizes are converted to it." },
          save: { type: "boolean", default: true, description: "Save the recipe when done. If false, get_import_status returns the draft for you to review and pass to create_recipe." },
          folder_ids: { type: "array", items: S },
          ...SPACE,
        },
        ["url"],
      ),
      outputSchema: { type: "object", required: ["job_id", "status"], properties: { job_id: S, status: S, cached: { type: "boolean" }, estimated_seconds: { type: "integer" } } },
    },
    {
      name: "create_upload",
      description: D.create_upload,
      scopes: ["recipes:write"],
      annotations: { ...WRITE, title: "Upload a file" },
      inputSchema: obj(
        {
          kind: { enum: ["image", "archive"] },
          content_type: { type: "string", minLength: 3, maxLength: 100, description: 'e.g. image/jpeg, image/png, application/zip; "application/octet-stream" for an export file whose type you do not know.' },
          size: { type: "integer", minimum: 1, description: "Exact size of the file in bytes." },
          filename: { type: "string", maxLength: 300, description: "Original file name (helps recognize the export format)." },
        },
        ["kind", "content_type", "size"],
      ),
      outputSchema: {
        type: "object",
        required: ["upload_id", "put_url", "method", "headers", "expires_at"],
        properties: { upload_id: S, put_url: S, method: { const: "PUT" }, headers: { type: "object", additionalProperties: S }, expires_at: S, max_bytes: { type: "integer" } },
      },
    },
    {
      name: "import_archive",
      description: D.import_archive,
      scopes: ["import", "recipes:write"],
      annotations: { ...WRITE, title: "Import an export from another app" },
      inputSchema: obj({ upload_id: S, folder_ids: { type: "array", items: S, description: "Folders to put every imported recipe in (see list_folders)." }, ...SPACE }, ["upload_id"]),
      outputSchema: { type: "object", required: ["job_id", "status"], properties: { job_id: S, status: S } },
    },
    {
      name: "get_import_status",
      description: D.get_import_status,
      scopes: ["import"],
      annotations: { ...READ, title: "Check import status" },
      inputSchema: obj({ job_id: S }, ["job_id"]),
      outputSchema: {
        type: "object",
        required: ["status", "progress"],
        properties: {
          status: { enum: ["queued", "downloading", "transcribing", "extracting", "running", "done", "failed", "canceled"] },
          stage: { type: ["string", "null"] },
          progress: { type: "number" },
          recipe_id: { type: ["string", "null"] },
          recipe_url: { type: ["string", "null"] },
          recipe: { description: "Draft (Panko Recipe JSON) when save was false." },
          format: { type: ["string", "null"], description: "import_archive: the export format detected (crouton, paprika…)." },
          recipes: { type: "object", properties: { done: { type: "integer" }, total: { type: "integer" } }, description: "import_archive: recipes read so far / total." },
          summary: {
            type: ["object", "null"],
            description: "import_archive, when done.",
            properties: { imported: { type: "integer" }, skipped: { type: "integer" }, failed: { type: "integer" }, failures: { type: "array", items: { type: "object", properties: { name: S, error: S } } }, tags_created: { type: "integer" } },
          },
          warnings: { type: "array", items: S },
          error: { type: ["object", "null"], properties: { code: S, message: S } },
        },
      },
    },
  ];
}

/** Scopes required for a call (import_recipe with save also requires recipes:write). */
export function requiredScopes(name: string, args: Json | undefined): Scope[] {
  const def = toolDefs().find((d) => d.name === name);
  if (!def) return [];
  if (name === "import_recipe" && args?.save !== false) return ["import", "recipes:write"];
  return def.scopes;
}

// ── Handlers ──

const ajv = createAjv({ allErrors: true, strict: false, coerceTypes: false });
let validateRecipe: ReturnType<typeof ajv.compile> | null = null;
let validateChanges: ReturnType<typeof ajv.compile> | null = null;
const inputValidators = new Map<string, ReturnType<typeof ajv.compile>>();

function ajvErrors(v: ReturnType<typeof ajv.compile>): string {
  return (v.errors ?? [])
    .slice(0, 15)
    .map((e) => `${e.instancePath || "/"} ${e.message}${e.params && "additionalProperty" in e.params ? ` (${(e.params as { additionalProperty: string }).additionalProperty})` : ""}`)
    .join("; ");
}

/** Recipe fields a restore writes (same list as the apps' "Restore this version"). */
const RESTORABLE = ["title", "summary", "notes", "language", "source", "author", "yield", "prepTime", "cookTime", "totalTime", "ingredients", "steps", "nutrition", "images", "video", "categories", "cuisines", "rating", "collectionIds", "tagIds"];

const iso = (ms: unknown): string | null => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const RECORD_FIELDS = ["title", "summary", "language", "source", "author", "yield", "prepTime", "cookTime", "totalTime", "ingredients", "steps", "notes", "nutrition", "video", "categories", "cuisines", "rating"];

export class McpTools {
  constructor(
    private readonly s: Services,
    private readonly imports: ImportService | null,
    private readonly feeds: FeedService | null = null,
  ) {}

  private recipeUrl(spaceId: string, id: string): string {
    return `${this.s.config.publicUrl}/#/recipe/${id}?space=${spaceId}`;
  }

  /** Space of the call: the requested one (if in the grant) or the default one. */
  private space(auth: AuthInfo, requested: unknown, min: "viewer" | "editor" = "viewer"): { id: string; role: "owner" | "editor" | "viewer" } {
    const user = auth.user;
    const ids = auth.oauth?.spaceIds ?? [];
    if (!ids.length) throw new ToolError("This connection has no access to any recipe book. Reconnect Panko and select at least one book.");
    let id: string;
    if (typeof requested === "string" && requested) {
      id = requested.toLowerCase();
      if (!ids.includes(id)) throw new ToolError(`Space "${requested}" is not available to this connection (see list_spaces).`);
    } else {
      const roles = ids.map((x) => ({ id: x, role: this.s.accounts.role(x, user.id)! }));
      id = ids.includes(user.default_space_id) ? user.default_space_id : (roles.find((r) => ROLE_RANK[r.role] >= ROLE_RANK.editor)?.id ?? ids[0]!);
    }
    const role = this.s.accounts.role(id, user.id);
    if (!role) throw new ToolError(`Space "${id}" is not available to this connection (see list_spaces).`);
    if (min === "editor" && role === "viewer") throw new ToolError("You only have viewer access to this space");
    return { id, role };
  }

  private recipeValues(spaceId: string, id: unknown): Record<string, unknown> {
    const rid = String(id ?? "").toLowerCase();
    const v = /^[0-9a-f-]{36}$/.test(rid) ? this.s.records.values(spaceId, "recipe", rid) : null;
    if (!v || v.deleted === true) throw new ToolError(`Recipe not found in space "${this.s.accounts.space(spaceId)?.name ?? spaceId}"`);
    return v;
  }

  /** Values of a visible (not deleted) record or a "not found" error. */
  private recordValues(spaceId: string, type: RecordType, id: unknown, what: string): { id: string; values: Record<string, unknown> } {
    const rid = String(id ?? "").toLowerCase();
    const v = /^[0-9a-f-]{36}$/.test(rid) ? this.s.records.values(spaceId, type, rid) : null;
    if (!v || v.deleted === true) throw new ToolError(`${what} "${id}" not found`);
    return { id: rid, values: v };
  }

  /** A recipe record as Panko Recipe JSON, with signed image URLs (the apps have no favorites: the flag is left out). */
  private recipeJson(spaceId: string, id: string, v: Record<string, unknown>): Json {
    const tags = this.tagMap(spaceId);
    const recipe = recordToRecipe(id, v, { tagNames: (t) => tags.get(t)?.name ?? null, blobUrl: (h) => signedBlobUrl(this.s, spaceId, h) }) as Json;
    // Stored image URLs (source) are replaced with the blob's signed URL so the MCP client can display it.
    recipe.images = ((recipe.images as Json[] | undefined) ?? []).map((i) => ({ ...i, url: signedBlobUrl(this.s, spaceId, i.hash) }));
    delete recipe.isFavorite;
    return recipe;
  }

  /** Removes an id from a list field of every recipe that has it (deleting a folder or a tag, like the apps). */
  private detachFromRecipes(auth: AuthInfo, spaceId: string, field: "collectionIds" | "tagIds", id: string): number {
    let n = 0;
    for (const r of this.s.records.list(spaceId, "recipe")) {
      const ids = (r.values[field] as string[] | undefined) ?? [];
      if (!ids.includes(id)) continue;
      this.write(auth, spaceId, "recipe", r.id, { [field]: ids.filter((x) => x !== id) });
      n++;
    }
    return n;
  }

  private shoppingItemJson(id: string, v: Record<string, unknown>, locale?: string | null): Json {
    const quantity = (v.quantity as number | null) ?? null;
    const unit = (v.unit as string | null) ?? null;
    return { item_id: id, name: String(v.name), quantity, unit, aisle: String(v.category ?? "other"), display: shoppingLine(String(v.name), quantity, unit, locale ?? undefined), recipes: shoppingItemRecipes(v as never).map((r) => ({ recipe_id: r.id, title: r.title })) };
  }

  private feedJson(id: string, v: Record<string, unknown>): Json {
    return { feed_id: id, url: String(v.url ?? ""), title: String(v.title ?? ""), site_url: (v.siteUrl as string | null) ?? null, status: (v.status as string | undefined) ?? "pending" };
  }

  private feedService(): FeedService {
    if (!this.feeds) throw new ToolError("Discover is not available on this server");
    return this.feeds;
  }

  /** A Discover post visible through this connection (its blog is followed by a space of the grant). */
  private feedItem(auth: AuthInfo, id: unknown): ReturnType<FeedService["itemFor"]> {
    const rid = String(id ?? "").toLowerCase();
    const notFound = new ToolError(`Post "${id}" not found (see list_feed_items)`);
    if (!/^[0-9a-f-]{36}$/.test(rid)) throw notFound;
    let item;
    try {
      item = this.feedService().itemFor(auth.user, rid);
    } catch (e) {
      if (e instanceof HttpError) throw notFound;
      throw e;
    }
    const grant = auth.oauth?.spaceIds ?? [];
    if (!item.spaceIds.some((sp) => grant.includes(sp))) throw notFound;
    return item;
  }

  private nextPlanSort(spaceId: string, day: string, meal: string | null, exclude?: string): number {
    const same = this.s.records.list(spaceId, "mealPlanEntry").filter((e) => e.id !== exclude && e.values.deleted !== true && e.values.day === day && (e.values.meal ?? null) === meal);
    return same.reduce((m, e) => Math.max(m, Number(e.values.sortIndex ?? 0)), -1) + 1;
  }

  /** the space's live meal sections in display order (ARCHITECTURE §4.5) */
  private mealSections(spaceId: string): MealSection[] {
    return resolveMealSections(this.s.records.list(spaceId, "mealSection", { includeDeleted: true }).map((r) => ({ id: r.id, ...(r.values as Record<string, unknown>) })));
  }

  private tagMap(spaceId: string): Map<string, { id: string; name: string; color: string }> {
    const m = new Map<string, { id: string; name: string; color: string }>();
    for (const t of this.s.records.list(spaceId, "tag")) if (t.values.deleted !== true) m.set(t.id, { id: t.id, name: String(t.values.name), color: String(t.values.color) });
    return m;
  }

  private folderMap(spaceId: string): Map<string, string> {
    const m = new Map<string, string>();
    for (const f of this.s.records.list(spaceId, "collection")) if (f.values.deleted !== true) m.set(f.id, String(f.values.name));
    return m;
  }

  private write(auth: AuthInfo, spaceId: string, type: RecordType, id: string, values: Record<string, unknown>, restoredFrom?: string): void {
    const r = this.s.records.write(spaceId, type, id, values, { updatedBy: auth.user.id, personalSpaceId: auth.user.personal_space_id, now: this.s.now(), restoredFrom });
    if (!r.ok) throw new ToolError(`Could not save (${r.rejection?.reason ?? "rejected"}${r.rejection && "message" in r.rejection ? `: ${(r.rejection as { message?: string }).message}` : ""})`);
  }

  /** Resolves tag names to ids, creating the missing ones (color gray). */
  private resolveTags(auth: AuthInfo, spaceId: string, names: string[]): string[] {
    const tags = this.tagMap(spaceId);
    const byName = new Map([...tags.values()].map((t) => [t.name.trim().toLowerCase(), t.id]));
    const out: string[] = [];
    for (const raw of names) {
      const name = raw.trim().slice(0, 50);
      if (!name) continue;
      let id = byName.get(name.toLowerCase());
      if (!id) {
        id = uuidv7(this.s.now());
        this.write(auth, spaceId, "tag", id, { name, color: "gray", createdAt: this.s.now(), deleted: false });
        byName.set(name.toLowerCase(), id);
      }
      if (!out.includes(id)) out.push(id);
    }
    return out;
  }

  private validFolders(spaceId: string, ids: unknown): string[] {
    if (!Array.isArray(ids)) return [];
    const folders = this.folderMap(spaceId);
    const out: string[] = [];
    for (const raw of ids) {
      const id = String(raw).toLowerCase();
      if (!folders.has(id)) throw new ToolError(`Folder "${raw}" not found (see list_folders).`);
      out.push(id);
    }
    return out;
  }

  /** get_import_status for an import_archive job; null when the id is not one of the user's archive imports. */
  private archiveStatus(auth: AuthInfo, id: string): Json | null {
    if (!this.imports || !/^[0-9a-f-]{36}$/.test(id)) return null;
    let job: ReturnType<ImportService["archives"]["get"]>;
    try {
      job = this.imports.archives.get(auth.user, id);
    } catch {
      return null;
    }
    if (!(auth.oauth?.spaceIds ?? []).includes(job.spaceId)) return null;
    const sum = job.summary;
    return {
      status: job.status,
      stage: null,
      progress: job.progress.total ? Math.min(1, job.progress.done / job.progress.total) : job.status === "done" ? 1 : 0,
      recipe_id: null,
      recipe_url: null,
      format: job.format,
      recipes: { done: job.progress.done, total: job.progress.total },
      summary: sum ? { imported: sum.imported.length, skipped: sum.skipped.length, failed: sum.failed.length, failures: sum.failed.slice(0, 20), tags_created: sum.tagsCreated } : null,
      warnings: [],
      error: job.error ? { code: job.error.code, message: job.error.code === "unknown_format" ? "The file is not an export Panko can read." : job.error.message } : null,
    };
  }

  /** Photos uploaded with create_upload → stored blobs (`[{hash, width?, height?}]`). */
  private async uploadedImages(auth: AuthInfo, spaceId: string, ids: unknown): Promise<{ hash: string; width?: number; height?: number }[]> {
    const list = Array.isArray(ids) ? ids.map((x) => String(x).toLowerCase()) : [];
    if (!list.length) return [];
    if (!this.imports) throw new ToolError("Uploads are not available on this server");
    for (const id of list) {
      const row = /^[0-9a-f-]{36}$/.test(id) ? this.imports.uploads.get(id) : null;
      if (!row || row.user_id !== auth.user.id) throw new ToolError(`Upload "${id}" not found (create it with create_upload)`);
      if (row.kind !== "image") throw new ToolError(`Upload "${id}" is not an image upload`);
    }
    try {
      return await this.imports.storeUploadedImages(auth.user.id, spaceId, list);
    } catch (e) {
      if (e instanceof HttpError) throw new ToolError(uploadErrorEn(e.code));
      throw e;
    }
  }

  private async images(spaceId: string, images: unknown, warnings: string[]): Promise<{ hash: string; url?: string }[]> {
    const urls = (Array.isArray(images) ? images : []).map((i) => (i as { url?: string })?.url).filter((u): u is string => typeof u === "string" && /^https?:\/\//.test(u));
    if (!urls.length || !this.imports) return [];
    const r = await this.imports.downloadImages(spaceId, urls);
    warnings.push(...r.warnings);
    return r.images;
  }

  validateInput(def: ToolDef, args: Json): void {
    let v = inputValidators.get(def.name);
    if (!v) {
      v = ajv.compile(def.inputSchema);
      inputValidators.set(def.name, v);
    }
    if (!v(args)) throw new ToolError(`Invalid arguments: ${ajvErrors(v)}`);
  }

  async call(name: ToolName, args: Json, auth: AuthInfo): Promise<Json> {
    const s = this.s;
    switch (name) {
      case "list_spaces": {
        const ids = auth.oauth?.spaceIds ?? [];
        const def = ids.length ? this.space(auth, undefined).id : null;
        return {
          spaces: s.accounts
            .spacesOf(auth.user.id)
            .filter((sp) => ids.includes(sp.id))
            .map((sp) => ({ id: sp.id, name: sp.name, role: sp.role, is_default: sp.id === def })),
        };
      }

      case "search_recipes": {
        const sp = this.space(auth, args.space_id);
        const q = String(args.query ?? "").trim();
        const limit = Number(args.limit ?? 20);
        const offset = args.cursor ? Number(decodeCursor<{ o: number }>(String(args.cursor))?.o ?? 0) : 0;
        const tags = this.tagMap(sp.id);
        const folders = this.folderMap(sp.id);
        let tagId: string | null = null;
        if (args.tag) {
          tagId = [...tags.values()].find((t) => t.name.toLowerCase() === String(args.tag).trim().toLowerCase())?.id ?? null;
          if (!tagId) return { recipes: [], next_cursor: null };
        }
        const folderId = args.folder_id ? String(args.folder_id).toLowerCase() : null;
        const ids = q
          ? s.records.search(sp.id, q, 500, 0).map((m) => m.id)
          : s.records
              .list(sp.id, "recipe")
              .sort((a, b) => b.updatedAt - a.updatedAt)
              .map((r) => r.id);
        const out: Json[] = [];
        for (const id of ids) {
          const v = s.records.values(sp.id, "recipe", id);
          if (!v || v.deleted === true) continue;
          const cids = (v.collectionIds as string[] | undefined) ?? [];
          const tids = (v.tagIds as string[] | undefined) ?? [];
          if (folderId && !cids.includes(folderId)) continue;
          if (tagId && !tids.includes(tagId)) continue;
          out.push({
            id,
            title: String(v.title ?? ""),
            summary: String(v.summary ?? "").slice(0, 300),
            total_time: (v.totalTime as string | null) ?? null,
            servings: ((v.yield as { servings?: number | null } | null)?.servings as number | null) ?? null,
            folders: cids.map((c) => folders.get(c)).filter((x): x is string => !!x),
            tags: tids.map((t) => tags.get(t)?.name).filter((x): x is string => !!x),
            recipe_url: this.recipeUrl(sp.id, id),
          });
        }
        return { recipes: out.slice(offset, offset + limit), next_cursor: offset + limit < out.length ? encodeCursor({ o: offset + limit }) : null };
      }

      case "get_recipe": {
        const sp = this.space(auth, args.space_id);
        const id = String(args.recipe_id).toLowerCase();
        const v = this.recipeValues(sp.id, id);
        const folders = this.folderMap(sp.id);
        const recipe = this.recipeJson(sp.id, id, v);
        return {
          recipe,
          folders: ((v.collectionIds as string[] | undefined) ?? []).filter((c) => folders.has(c)).map((c) => ({ id: c, name: folders.get(c)! })),
          rating: Number(v.rating ?? 0),
          recipe_url: this.recipeUrl(sp.id, id),
        };
      }

      case "create_recipe": {
        const sp = this.space(auth, args.space_id, "editor");
        validateRecipe ??= ajv.compile(recipeSchema());
        if (!validateRecipe(args.recipe)) throw new ToolError(`The recipe does not match the Panko Recipe JSON schema: ${ajvErrors(validateRecipe)}`);
        const warnings: string[] = [];
        let recipe = normalizeDraft(args.recipe as PankoRecipe, {});
        if (!recipe.source) recipe = { ...recipe, source: { kind: "text" } } as PankoRecipe;
        const folderIds = this.validFolders(sp.id, args.folder_ids);
        const tagIds = this.resolveTags(auth, sp.id, (recipe.tags as string[] | undefined) ?? []);
        const uploaded = await this.uploadedImages(auth, sp.id, args.image_upload_ids);
        const images = [...uploaded, ...(await this.images(sp.id, recipe.images, warnings))].filter((im, i, all) => all.findIndex((x) => x.hash === im.hash) === i).slice(0, 20);
        const id = uuidv7(s.now());
        // The apps have no favorites: the flag is never set from MCP.
        const values = recipeToRecord({ ...recipe, images, isFavorite: false } as PankoRecipe, { tagIds, collectionIds: folderIds, createdAt: s.now() });
        this.write(auth, sp.id, "recipe", id, values);
        return { recipe_id: id, recipe_url: this.recipeUrl(sp.id, id), warnings };
      }

      case "update_recipe": {
        const sp = this.space(auth, args.space_id, "editor");
        const id = String(args.recipe_id).toLowerCase();
        this.recipeValues(sp.id, id);
        const values: Record<string, unknown> = {};
        const warnings: string[] = [];
        if (args.changes !== undefined) {
          if (!validateChanges) {
            const sch = { ...recipeSchema() };
            delete sch.required;
            validateChanges = ajv.compile(sch);
          }
          if (!validateChanges(args.changes)) throw new ToolError(`Invalid changes: ${ajvErrors(validateChanges)}`);
          const ch = args.changes as Json;
          for (const k of Object.keys(ch)) {
            if (RECORD_FIELDS.includes(k)) values[k] = ch[k];
            else if (k === "tags") values.tagIds = this.resolveTags(auth, sp.id, ch.tags ?? []);
            else if (k === "images") values.images = await this.images(sp.id, ch.images, warnings);
            else if (!["format", "formatVersion", "id", "createdAt", "updatedAt", "isFavorite"].includes(k)) throw new ToolError(`Field "${k}" cannot be changed`);
          }
          if ("ingredients" in values || "steps" in values || "title" in values) {
            const norm = normalizeDraft({ title: (values.title as string) ?? "x", ingredients: (values.ingredients as never) ?? [], steps: (values.steps as never) ?? [] } as PankoRecipe, {});
            if ("ingredients" in values) values.ingredients = norm.ingredients;
            if ("steps" in values) values.steps = norm.steps;
          }
        }
        if (args.folder_ids !== undefined) values.collectionIds = this.validFolders(sp.id, args.folder_ids);
        if (args.rating !== undefined) values.rating = args.rating;
        if (args.image_upload_ids !== undefined) {
          const uploaded = await this.uploadedImages(auth, sp.id, args.image_upload_ids);
          const rest = (values.images as Json[] | undefined) ?? ((this.recipeValues(sp.id, id).images as Json[] | undefined) ?? []);
          values.images = [...uploaded, ...rest].filter((im, i, all) => all.findIndex((x) => x.hash === im.hash) === i).slice(0, 20);
        }
        if (Object.keys(values).length) this.write(auth, sp.id, "recipe", id, values);
        const fields = Object.keys(values).map((k) => ({ tagIds: "tags", collectionIds: "folder_ids" })[k] ?? k);
        return { recipe_id: id, updated_fields: fields, recipe_url: this.recipeUrl(sp.id, id), ...(warnings.length ? { warnings } : {}) };
      }

      case "list_folders": {
        const sp = this.space(auth, args.space_id);
        const counts = new Map<string, number>();
        for (const r of s.records.list(sp.id, "recipe")) if (r.values.deleted !== true) for (const c of (r.values.collectionIds as string[] | undefined) ?? []) counts.set(c, (counts.get(c) ?? 0) + 1);
        const folders = s.records
          .list(sp.id, "collection")
          .filter((f) => f.values.deleted !== true)
          .sort((a, b) => Number(a.values.sortIndex ?? 0) - Number(b.values.sortIndex ?? 0))
          .map((f) => ({ id: f.id, name: String(f.values.name), recipe_count: counts.get(f.id) ?? 0 }));
        return { folders };
      }

      case "list_tags": {
        const sp = this.space(auth, args.space_id);
        const counts = new Map<string, number>();
        for (const r of s.records.list(sp.id, "recipe")) if (r.values.deleted !== true) for (const t of (r.values.tagIds as string[] | undefined) ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
        return { tags: [...this.tagMap(sp.id).values()].sort((a, b) => a.name.localeCompare(b.name)).map((t) => ({ ...t, recipe_count: counts.get(t.id) ?? 0 })) };
      }

      case "list_meal_sections": {
        const sp = this.space(auth, args.space_id);
        return { sections: this.mealSections(sp.id).map((m) => ({ meal: m.ref, name: mealName(m), builtin: m.builtin !== null })) };
      }

      case "plan_meal": {
        const sp = this.space(auth, args.space_id, "editor");
        const day = String(args.date);
        if (Number.isNaN(Date.parse(`${day}T00:00:00Z`))) throw new ToolError("date must be a valid YYYY-MM-DD date");
        const sections = this.mealSections(sp.id);
        const meal = findMeal(sections, args.meal as string | null | undefined);
        let title: string;
        let recipeId: string | null = null;
        if (args.recipe_id) {
          recipeId = String(args.recipe_id).toLowerCase();
          title = String(this.recipeValues(sp.id, recipeId).title ?? "");
        } else title = String(args.note ?? "").trim();
        if (!title) throw new ToolError("note cannot be empty");
        const sortIndex = this.nextPlanSort(sp.id, day, meal);
        const id = uuidv7(s.now());
        this.write(auth, sp.id, "mealPlanEntry", id, { day, kind: recipeId ? "recipe" : "note", meal, recipeId, title: title.slice(0, 1000), servings: args.servings ?? 0, sortIndex, createdAt: s.now(), deleted: false });
        return { entry_id: id, date: day, meal, meal_name: mealNameOf(sections, meal), title };
      }

      case "get_plan": {
        const sp = this.space(auth, args.space_id);
        const start = String(args.start_date);
        const end = String(args.end_date);
        const t0 = Date.parse(`${start}T00:00:00Z`);
        const t1 = Date.parse(`${end}T00:00:00Z`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || Number.isNaN(t0) || Number.isNaN(t1)) throw new ToolError("Dates must be YYYY-MM-DD");
        if (t1 < t0) throw new ToolError("end_date must not be before start_date");
        if ((t1 - t0) / 86_400_000 > 30) throw new ToolError("The range can cover at most 31 days");
        const sections = this.mealSections(sp.id);
        const order = new Map<string | null, number>(sections.map((m, i) => [m.ref, i]));
        const rank = (meal: unknown) => order.get(effectiveMeal(sections, meal as string | null)) ?? sections.length;
        const entries = s.records
          .list(sp.id, "mealPlanEntry")
          .filter((e) => e.values.deleted !== true && String(e.values.day) >= start && String(e.values.day) <= end)
          .sort((a, b) => String(a.values.day).localeCompare(String(b.values.day)) || rank(a.values.meal) - rank(b.values.meal) || Number(a.values.sortIndex) - Number(b.values.sortIndex));
        const days = new Map<string, Json[]>();
        for (const e of entries) {
          const d = String(e.values.day);
          if (!days.has(d)) days.set(d, []);
          const meal = effectiveMeal(sections, e.values.meal as string | null);
          days.get(d)!.push({ entry_id: e.id, kind: e.values.kind, meal, meal_name: mealNameOf(sections, meal), recipe_id: e.values.recipeId ?? null, title: String(e.values.title ?? ""), servings: Number(e.values.servings) > 0 ? Number(e.values.servings) : null });
        }
        return { days: [...days.entries()].map(([date, list]) => ({ date, entries: list })) };
      }

      case "add_to_shopping_list": {
        const sp = this.space(auth, args.space_id, "editor");
        const existingRecs = s.records.list(sp.id, "shoppingItem").filter((i) => i.values.deleted !== true);
        const existing: ExistingShoppingItem[] = existingRecs.map((i) => ({
          id: i.id,
          name: String(i.values.name),
          quantity: (i.values.quantity as number | null) ?? null,
          unit: (i.values.unit as string | null) ?? null,
          isChecked: i.values.isChecked === true,
          recipes: (i.values.recipes as ShoppingRecipeRef[] | undefined) ?? null,
          recipeId: (i.values.recipeId as string | null) ?? null,
          recipeTitle: (i.values.recipeTitle as string | null) ?? null,
        }));
        const groups: ShoppingGroup[] = [];
        const savedGroup = (recipeId: unknown, title: unknown, servings: unknown, lines: unknown): ShoppingGroup => {
          const id = String(recipeId).toLowerCase();
          const v = this.recipeValues(sp.id, id);
          const name = typeof title === "string" && title.trim() ? title.trim() : String(v.title ?? "").trim();
          const recipe = name ? { id, title: name } : null;
          if (Array.isArray(lines) && lines.length) return { lines: lines as string[], recipe };
          const ingredients = ((v.ingredients as { items?: { text?: string }[] }[] | undefined) ?? []).flatMap((sec) => (sec.items ?? []).map((it) => String(it.text ?? "")));
          const original = (v.yield as { servings?: number | null } | null | undefined)?.servings ?? null;
          return { lines: ingredients, factor: servingsFactor(original, (servings as number | undefined) ?? null), recipe };
        };
        for (const g of (args.recipes as Json[] | undefined) ?? []) {
          if (g.recipe_id) groups.push(savedGroup(g.recipe_id, g.recipe_title, g.servings, g.ingredients));
          else {
            const title = typeof g.recipe_title === "string" ? g.recipe_title.trim() : "";
            if (!title) throw new ToolError("Each recipes group needs recipe_id or recipe_title");
            if (!Array.isArray(g.ingredients) || !g.ingredients.length) throw new ToolError(`Group "${title}" has no recipe_id, so it needs its ingredients`);
            if (g.servings != null) throw new ToolError(`servings only applies to saved recipes (recipe_id); write the quantities of "${title}" for the servings you want`);
            groups.push({ lines: g.ingredients as string[], recipe: { id: null, title: title.slice(0, 300) } });
          }
        }
        // Old style: recipe_id (+ servings) adds every ingredient; items alongside it are attributed to that recipe too.
        if (args.recipe_id) {
          const g = savedGroup(args.recipe_id, null, args.servings, null);
          groups.push(g);
          if (Array.isArray(args.items) && args.items.length) groups.push({ lines: args.items as string[], recipe: g.recipe });
        } else if (Array.isArray(args.items) && args.items.length) groups.push({ lines: args.items as string[], recipe: null });
        const addition = addGroupsToShopping(groups, existing);
        const recipesJson = (list: ShoppingRecipeRef[]) => list.map((r) => ({ recipe_id: r.id, title: r.title }));
        const added: Json[] = [];
        for (const it of addition.added) {
          const id = uuidv7(s.now());
          this.write(auth, sp.id, "shoppingItem", id, { name: it.name, quantity: it.quantity, unit: it.unit, category: it.category, isChecked: false, ...shoppingRecipeFields(it.recipes), createdAt: s.now(), deleted: false });
          added.push({ item_id: id, name: it.name, quantity: it.quantity, unit: it.unit, aisle: it.category, display: shoppingLine(it.name, it.quantity, it.unit, auth.user.locale), recipes: recipesJson(it.recipes) });
        }
        const merged: Json[] = [];
        for (const m of addition.merged) {
          const values: Json = {};
          if (m.quantityChanged) values.quantity = m.quantity;
          if (m.recipesChanged) Object.assign(values, shoppingRecipeFields(m.recipes));
          this.write(auth, sp.id, "shoppingItem", m.id, values);
          const cat = String(existingRecs.find((r) => r.id === m.id)?.values.category ?? "other");
          merged.push({ item_id: m.id, name: m.name, quantity: m.quantity, unit: m.unit, aisle: cat, display: shoppingLine(m.name, m.quantity, m.unit, auth.user.locale), recipes: recipesJson(m.recipes) });
        }
        return { added, merged };
      }

      case "get_shopping_list": {
        const sp = this.space(auth, args.space_id);
        const items = s.records.list(sp.id, "shoppingItem").filter((i) => i.values.deleted !== true);
        const known = new Set(SHOPPING_CATEGORIES.map((c) => c.id as string));
        const lang = userLang(auth.user.locale);
        const aisleTitle = (id: string) => t(lang, `aisle_${id}` as TextKey);
        const aisles = SHOPPING_CATEGORIES.map((c) => ({
          aisle: c.id,
          title: aisleTitle(c.id),
          items: items
            .filter((i) => (args.include_checked === true || i.values.isChecked !== true) && (i.values.category === c.id || (c.id === "other" && !known.has(String(i.values.category)))))
            .sort((a, b) => Number(a.values.createdAt ?? 0) - Number(b.values.createdAt ?? 0))
            .map((i) => ({
              item_id: i.id,
              name: String(i.values.name),
              quantity: (i.values.quantity as number | null) ?? null,
              unit: (i.values.unit as string | null) ?? null,
              display: shoppingLine(String(i.values.name), (i.values.quantity as number | null) ?? null, (i.values.unit as string | null) ?? null, auth.user.locale),
              is_checked: i.values.isChecked === true,
              recipes: shoppingItemRecipes(i.values as never).map((r) => ({ recipe_id: r.id, title: r.title })),
              recipe_title: (i.values.recipeTitle as string | null) ?? null,
            })),
        })).filter((a) => a.items.length);
        const text = shoppingText(items.map((i) => ({ name: String(i.values.name), quantity: (i.values.quantity as number | null) ?? null, unit: (i.values.unit as string | null) ?? null, category: String(i.values.category), isChecked: i.values.isChecked === true })), aisleTitle, auth.user.locale);
        return { aisles, text };
      }

      case "duplicate_recipe": {
        const sp = this.space(auth, args.space_id, "editor");
        const src = String(args.recipe_id).toLowerCase();
        const v = this.recipeValues(sp.id, src);
        // Like the apps: a full copy (photos shared by hash, same folders and tags) titled "<title> (copy)".
        const suffix = t(userLang(auth.user.locale), "copy_suffix");
        const title = `${String(v.title ?? "")} ${suffix}`.trim().slice(0, 300);
        const id = uuidv7(s.now());
        const values: Record<string, unknown> = { ...v, title, createdAt: s.now(), deleted: false };
        this.write(auth, sp.id, "recipe", id, values);
        return { recipe_id: id, title, recipe_url: this.recipeUrl(sp.id, id) };
      }

      case "delete_recipe": {
        const sp = this.space(auth, args.space_id, "editor");
        const ids = (args.recipe_ids as string[]).map((r) => String(r).toLowerCase());
        const found = ids.map((id) => ({ id, title: String(this.recipeValues(sp.id, id).title ?? "") }));
        for (const r of found) this.write(auth, sp.id, "recipe", r.id, { deleted: true });
        return { deleted: found.map((r) => ({ recipe_id: r.id, title: r.title })) };
      }

      case "organize_recipes": {
        const sp = this.space(auth, args.space_id, "editor");
        const ids = (args.recipe_ids as string[]).map((r) => String(r).toLowerCase());
        const recipes = ids.map((id) => ({ id, v: this.recipeValues(sp.id, id) }));
        const addF = this.validFolders(sp.id, args.add_folder_ids);
        const removeF = new Set(((args.remove_folder_ids as string[] | undefined) ?? []).map((x) => String(x).toLowerCase()));
        const before = new Set(this.tagMap(sp.id).keys());
        const addT = this.resolveTags(auth, sp.id, (args.add_tags as string[] | undefined) ?? []);
        const createdTags = addT.filter((t) => !before.has(t)).map((t) => this.tagMap(sp.id).get(t)!.name);
        const byName = new Map([...this.tagMap(sp.id).values()].map((t) => [t.name.trim().toLowerCase(), t.id]));
        const removeT = new Set(((args.remove_tags as string[] | undefined) ?? []).map((n) => byName.get(n.trim().toLowerCase())).filter((x): x is string => !!x));
        const apply = (list: string[], add: string[], remove: Set<string>) => [...list.filter((x) => !remove.has(x)), ...add.filter((x) => !list.includes(x) && !remove.has(x))];
        const updated: string[] = [];
        for (const r of recipes) {
          const cids = (r.v.collectionIds as string[] | undefined) ?? [];
          const tids = (r.v.tagIds as string[] | undefined) ?? [];
          const values: Record<string, unknown> = {};
          const nc = apply(cids, addF, removeF);
          const nt = apply(tids, addT, removeT);
          if (!sameJson(nc, cids)) values.collectionIds = nc;
          if (!sameJson(nt, tids)) values.tagIds = nt;
          if (!Object.keys(values).length) continue;
          this.write(auth, sp.id, "recipe", r.id, values);
          updated.push(r.id);
        }
        return { updated_recipe_ids: updated, created_tags: createdTags };
      }

      case "create_folder": {
        const sp = this.space(auth, args.space_id, "editor");
        const name = String(args.name).trim().slice(0, 100);
        if (!name) throw new ToolError("name cannot be empty");
        const existing = [...this.folderMap(sp.id).entries()].find(([, n]) => normalizeTitle(n) === normalizeTitle(name));
        if (existing) return { folder: { id: existing[0], name: existing[1] }, created: false };
        const id = uuidv7(s.now());
        this.write(auth, sp.id, "collection", id, { name, sortIndex: 0, createdAt: s.now(), deleted: false });
        return { folder: { id, name }, created: true };
      }

      case "rename_folder": {
        const sp = this.space(auth, args.space_id, "editor");
        const f = this.recordValues(sp.id, "collection", args.folder_id, "Folder");
        const name = String(args.name).trim().slice(0, 100);
        if (!name) throw new ToolError("name cannot be empty");
        if (f.values.name !== name) this.write(auth, sp.id, "collection", f.id, { name });
        return { folder: { id: f.id, name } };
      }

      case "delete_folder": {
        const sp = this.space(auth, args.space_id, "editor");
        const f = this.recordValues(sp.id, "collection", args.folder_id, "Folder");
        this.write(auth, sp.id, "collection", f.id, { deleted: true });
        return { folder_id: f.id, recipes_updated: this.detachFromRecipes(auth, sp.id, "collectionIds", f.id) };
      }

      case "create_tag": {
        const sp = this.space(auth, args.space_id, "editor");
        const name = String(args.name).trim().slice(0, 60);
        if (!name) throw new ToolError("name cannot be empty");
        const existing = [...this.tagMap(sp.id).values()].find((t) => t.name.trim().toLowerCase() === name.toLowerCase());
        if (existing) return { tag: existing, created: false };
        const id = uuidv7(s.now());
        const color = (args.color as string | undefined) ?? "blue";
        this.write(auth, sp.id, "tag", id, { name, color, createdAt: s.now(), deleted: false });
        return { tag: { id, name, color }, created: true };
      }

      case "update_tag": {
        const sp = this.space(auth, args.space_id, "editor");
        const t = this.recordValues(sp.id, "tag", args.tag_id, "Tag");
        const values: Record<string, unknown> = {};
        if (args.name !== undefined) {
          const name = String(args.name).trim().slice(0, 60);
          if (!name) throw new ToolError("name cannot be empty");
          if (name !== t.values.name) values.name = name;
        }
        if (args.color !== undefined && args.color !== t.values.color) values.color = args.color;
        if (Object.keys(values).length) this.write(auth, sp.id, "tag", t.id, values);
        const after = { ...t.values, ...values };
        return { tag: { id: t.id, name: String(after.name), color: String(after.color) } };
      }

      case "delete_tag": {
        const sp = this.space(auth, args.space_id, "editor");
        const t = this.recordValues(sp.id, "tag", args.tag_id, "Tag");
        this.write(auth, sp.id, "tag", t.id, { deleted: true });
        return { tag_id: t.id, recipes_updated: this.detachFromRecipes(auth, sp.id, "tagIds", t.id) };
      }

      case "update_plan_entry": {
        const sp = this.space(auth, args.space_id, "editor");
        const e = this.recordValues(sp.id, "mealPlanEntry", args.entry_id, "Meal plan entry");
        const values: Record<string, unknown> = {};
        const day = args.date !== undefined ? String(args.date) : String(e.values.day);
        if (Number.isNaN(Date.parse(`${day}T00:00:00Z`))) throw new ToolError("date must be a valid YYYY-MM-DD date");
        const sections = this.mealSections(sp.id);
        const meal = args.meal !== undefined ? findMeal(sections, args.meal as string | null) : ((e.values.meal as string | null) ?? null);
        // Moved to another day or slot: appended at the end of it (like the apps' "Move to").
        if (day !== e.values.day || meal !== ((e.values.meal as string | null) ?? null)) {
          values.day = day;
          values.meal = meal;
          values.sortIndex = this.nextPlanSort(sp.id, day, meal, e.id);
        }
        if (args.recipe_id !== undefined) {
          const rid = String(args.recipe_id).toLowerCase();
          const r = this.recipeValues(sp.id, rid);
          Object.assign(values, { kind: "recipe", recipeId: rid, title: String(r.title ?? "").slice(0, 1000) });
        }
        if (args.note !== undefined) {
          if ((values.kind ?? e.values.kind) !== "note") throw new ToolError("note can only be changed on a note entry; use recipe_id to change a recipe entry");
          const note = String(args.note).trim();
          if (!note) throw new ToolError("note cannot be empty");
          values.title = note.slice(0, 1000);
        }
        if (args.servings !== undefined) values.servings = args.servings;
        for (const k of Object.keys(values)) if (sameJson(values[k], e.values[k])) delete values[k];
        if (Object.keys(values).length) this.write(auth, sp.id, "mealPlanEntry", e.id, values);
        const v = { ...e.values, ...values };
        const shown = effectiveMeal(sections, v.meal as string | null);
        return { entry_id: e.id, date: String(v.day), meal: shown, meal_name: mealNameOf(sections, shown), kind: v.kind, recipe_id: (v.recipeId as string | null) ?? null, title: String(v.title ?? ""), servings: Number(v.servings) > 0 ? Number(v.servings) : null };
      }

      case "remove_from_plan": {
        const sp = this.space(auth, args.space_id, "editor");
        const entries = (args.entry_ids as string[]).map((id) => this.recordValues(sp.id, "mealPlanEntry", id, "Meal plan entry"));
        for (const e of entries) this.write(auth, sp.id, "mealPlanEntry", e.id, { deleted: true });
        return { removed: entries.map((e) => e.id) };
      }

      case "check_shopping_items": {
        const sp = this.space(auth, args.space_id, "editor");
        const checked = args.checked !== false;
        const items = (args.item_ids as string[]).map((id) => this.recordValues(sp.id, "shoppingItem", id, "Shopping item"));
        for (const i of items) if ((i.values.isChecked === true) !== checked) this.write(auth, sp.id, "shoppingItem", i.id, { isChecked: checked });
        return { updated: items.map((i) => i.id) };
      }

      case "edit_shopping_item": {
        const sp = this.space(auth, args.space_id, "editor");
        const it = this.recordValues(sp.id, "shoppingItem", args.item_id, "Shopping item");
        const values: Record<string, unknown> = {};
        if (args.text !== undefined) {
          const p = parseIngredient(String(args.text).trim());
          if (p.isSection || !p.name.trim()) throw new ToolError("text must be a shopping line like \"300 g flour\"");
          values.name = p.name.slice(0, 300);
          values.quantity = p.quantity;
          values.unit = p.unit;
          // A different product goes to its own aisle (unless one is given).
          if (normalizeTitle(p.name) !== normalizeTitle(String(it.values.name))) values.category = categorize(p.name);
        }
        if (args.aisle !== undefined) values.category = args.aisle;
        for (const k of Object.keys(values)) if (sameJson(values[k], it.values[k])) delete values[k];
        if (Object.keys(values).length) this.write(auth, sp.id, "shoppingItem", it.id, values);
        return this.shoppingItemJson(it.id, { ...it.values, ...values }, auth.user.locale);
      }

      case "remove_shopping_items": {
        const sp = this.space(auth, args.space_id, "editor");
        let ids: string[];
        if (args.item_ids) ids = (args.item_ids as string[]).map((id) => this.recordValues(sp.id, "shoppingItem", id, "Shopping item").id);
        else
          ids = s.records
            .list(sp.id, "shoppingItem")
            .filter((i) => i.values.deleted !== true && (args.which === "all" || i.values.isChecked === true))
            .map((i) => i.id);
        for (const id of ids) this.write(auth, sp.id, "shoppingItem", id, { deleted: true });
        return { removed: ids };
      }

      case "log_cooked": {
        const sp = this.space(auth, args.space_id, "editor");
        const rid = String(args.recipe_id).toLowerCase();
        this.recipeValues(sp.id, rid);
        let cookedAt = s.now();
        if (args.date !== undefined) {
          // Noon UTC keeps the same calendar day in (almost) every time zone.
          cookedAt = Date.parse(`${args.date}T12:00:00Z`);
          if (Number.isNaN(cookedAt)) throw new ToolError("date must be a valid YYYY-MM-DD date");
          if (cookedAt > s.now() + 86_400_000) throw new ToolError("date cannot be in the future");
        }
        const id = uuidv7(s.now());
        this.write(auth, sp.id, "cookLog", id, { recipeId: rid, cookedAt, servings: (args.servings as number | undefined) ?? null, note: String(args.note ?? "").trim().slice(0, 2000), createdAt: s.now(), deleted: false });
        return { log_id: id, recipe_id: rid, cooked_at: iso(cookedAt)! };
      }

      case "get_cook_history": {
        const sp = this.space(auth, args.space_id);
        const rid = args.recipe_id ? String(args.recipe_id).toLowerCase() : null;
        if (rid) this.recipeValues(sp.id, rid);
        const titles = new Map(s.records.list(sp.id, "recipe").map((r) => [r.id, String(r.values.title ?? "")]));
        const entries = s.records
          .list(sp.id, "cookLog")
          .filter((c) => c.values.deleted !== true && (!rid || c.values.recipeId === rid))
          .sort((a, b) => Number(b.values.cookedAt ?? 0) - Number(a.values.cookedAt ?? 0))
          .slice(0, Number(args.limit ?? 30))
          .map((c) => ({
            log_id: c.id,
            recipe_id: String(c.values.recipeId),
            recipe_title: titles.get(String(c.values.recipeId)) ?? null,
            cooked_at: iso(c.values.cookedAt) ?? "",
            servings: (c.values.servings as number | null) ?? null,
            note: String(c.values.note ?? ""),
          }));
        return { entries };
      }

      case "get_recipe_history": {
        const sp = this.space(auth, args.space_id);
        const id = String(args.recipe_id).toLowerCase();
        const current = this.recipeValues(sp.id, id);
        const limit = Number(args.limit ?? 20);
        const before = args.cursor ? (decodeCursor<{ c: number }>(String(args.cursor))?.c ?? null) : null;
        const rev = (r: { id: string; updatedAt: number; user: { name: string | null }; device: { name: string } | null; changed: string[]; restoredFrom: string | null }) => ({
          revision_id: r.id,
          at: iso(r.updatedAt)!,
          user_name: r.user.name,
          device_name: r.device?.name ?? null,
          changed: r.changed,
          restored_from: r.restoredFrom,
        });
        const page = s.records.revisions.list(sp.id, "recipe", id, { before, limit });
        const out: Json = { revisions: page.items.map(rev), next_cursor: page.next === null ? null : encodeCursor({ c: page.next }) };
        if (args.revision_id) {
          const detail = /^[0-9a-f-]{36}$/i.test(String(args.revision_id)) ? s.records.revisions.get(sp.id, "recipe", id, String(args.revision_id), current) : null;
          if (!detail) throw new ToolError(`Version "${args.revision_id}" not found (see get_recipe_history)`);
          out.version = { revision: rev(detail.revision), before: detail.before, after: detail.after, recipe: this.recipeJson(sp.id, id, { ...detail.fields, createdAt: current.createdAt }) };
        }
        return out;
      }

      case "restore_recipe_version": {
        const sp = this.space(auth, args.space_id, "editor");
        const id = String(args.recipe_id).toLowerCase();
        const current = this.recipeValues(sp.id, id);
        const revisionId = String(args.revision_id).toLowerCase();
        const detail = /^[0-9a-f-]{36}$/.test(revisionId) ? s.records.revisions.get(sp.id, "recipe", id, revisionId, current) : null;
        if (!detail) throw new ToolError(`Version "${args.revision_id}" not found (see get_recipe_history)`);
        const values: Record<string, unknown> = {};
        for (const f of RESTORABLE) if (f in detail.fields && !sameJson(detail.fields[f], current[f])) values[f] = detail.fields[f];
        if (Object.keys(values).length) this.write(auth, sp.id, "recipe", id, values, detail.revision.id);
        const fields = Object.keys(values).map((k) => ({ tagIds: "tags", collectionIds: "folder_ids" })[k] ?? k);
        return { recipe_id: id, restored_fields: fields, recipe_url: this.recipeUrl(sp.id, id) };
      }

      case "list_feeds": {
        const sp = this.space(auth, args.space_id);
        const feeds = s.records
          .list(sp.id, "feed")
          .filter((f) => f.values.deleted !== true)
          .sort((a, b) => Number(a.values.createdAt ?? 0) - Number(b.values.createdAt ?? 0))
          .map((f) => this.feedJson(f.id, f.values));
        return { feeds };
      }

      case "follow_feed": {
        const sp = this.space(auth, args.space_id, "editor");
        const service = this.feedService();
        let resolved;
        try {
          resolved = await service.resolve(String(args.url));
        } catch (e) {
          if (e instanceof HttpError) throw new ToolError(e.code === "not_a_feed" ? "No RSS or Atom feed was found at that address." : e.code === "invalid_request" ? "url is not a valid web address" : "That address could not be downloaded.");
          throw e;
        }
        const same = s.records.list(sp.id, "feed").find((f) => f.values.deleted !== true && [f.values.url, f.values.feedUrl].some((u) => typeof u === "string" && u.replace(/\/+$/, "").toLowerCase() === resolved.feedUrl.replace(/\/+$/, "").toLowerCase()));
        if (same) return { feed: this.feedJson(same.id, same.values), already_following: true };
        const title = (String(args.title ?? "").trim() || resolved.title.trim() || new URL(resolved.feedUrl).hostname.replace(/^www\./, "")).slice(0, 300);
        const id = uuidv7(s.now());
        this.write(auth, sp.id, "feed", id, { url: resolved.feedUrl.slice(0, 2000), title, createdAt: s.now(), deleted: false });
        return { feed: this.feedJson(id, s.records.values(sp.id, "feed", id)!), already_following: false };
      }

      case "unfollow_feed": {
        const sp = this.space(auth, args.space_id, "editor");
        const f = this.recordValues(sp.id, "feed", args.feed_id, "Followed blog");
        this.write(auth, sp.id, "feed", f.id, { deleted: true });
        return { feed_id: f.id };
      }

      case "list_feed_items": {
        const sp = this.space(auth, args.space_id);
        const service = this.feedService();
        const feedId = args.feed_id ? this.recordValues(sp.id, "feed", args.feed_id, "Followed blog").id : null;
        let page;
        try {
          page = service.listItems(auth.user, sp.id, { feedId, state: (args.state as "visible" | "unread" | "saved" | "hidden" | undefined) ?? "visible", cursor: (args.cursor as string | undefined) ?? null, limit: Number(args.limit ?? 20) });
        } catch (e) {
          if (e instanceof HttpError) throw new ToolError("cursor is not valid");
          throw e;
        }
        return {
          items: page.items.map((i) => ({
            item_id: i.id,
            feed_id: i.feedId,
            feed_title: i.feedTitle ?? "",
            title: i.title,
            summary: i.summary.slice(0, 300),
            url: i.url,
            image_url: i.imageUrl,
            published_at: iso(i.publishedAt),
            ...i.state,
          })),
          next_cursor: page.nextCursor,
        };
      }

      case "mark_feed_items": {
        const personal = auth.user.personal_space_id;
        if (!personal) throw new ToolError("This account has no personal recipe book");
        const items = (args.item_ids as string[]).map((id) => this.feedItem(auth, id));
        const out: Json[] = [];
        for (const item of items) {
          // Same record as the apps: feedItemState in the user's personal space, one per post.
          const sid = feedItemStateId(item.id);
          const prev = s.records.values(personal, "feedItemState", sid);
          const live = prev && prev.deleted !== true;
          const patch: Record<string, unknown> = {};
          if (args.read !== undefined) patch.read = args.read;
          if (args.hidden !== undefined) patch.hidden = args.hidden;
          const values = live ? patch : { itemId: item.id, read: false, saved: false, hidden: false, ...patch, createdAt: s.now(), deleted: false };
          if (!live || Object.entries(patch).some(([k, v]) => prev![k] !== v)) this.write(auth, personal, "feedItemState", sid, values);
          const v = s.records.values(personal, "feedItemState", sid)!;
          out.push({ item_id: item.id, read: v.read === true, saved: v.saved === true, hidden: v.hidden === true });
        }
        return { items: out };
      }

      case "save_feed_item": {
        if (!this.imports) throw new ToolError("Server-side import is not available on this server");
        const sp = this.space(auth, args.space_id, "editor");
        const item = this.feedItem(auth, args.item_id);
        if (!item.url) throw new ToolError("This post has no link to import");
        const folderIds = this.validFolders(sp.id, args.folder_ids);
        const caps = s.capabilities(auth.user);
        try {
          const res = await this.imports.create(
            auth.user,
            {
              spaceId: sp.id,
              locale: auth.user.locale,
              input: { kind: "url", url: item.url },
              options: { ai: caps.ai.kinds.urlFallback, save: true },
              collectionIds: folderIds,
              // When the recipe is saved, the post is marked as saved (Discover module).
              feedItemId: item.id,
            },
            null,
          );
          const job = res.job as { id: string; status: string; cached: boolean };
          return { job_id: job.id, status: job.status, cached: job.cached, estimated_seconds: 15 };
        } catch (e) {
          if (e instanceof HttpError && e.code === "quota_exceeded") throw new ToolError("The daily AI import limit for this account has been reached. Try again tomorrow.");
          throw e;
        }
      }

      case "import_recipe": {
        if (!this.imports) throw new ToolError("Server-side import is not available on this server");
        const save = args.save !== false;
        const sp = this.space(auth, args.space_id, "editor");
        const n = normalizeUrl(String(args.url));
        if (!n) throw new ToolError("url is not a valid http(s) URL");
        const video = !!n.platform;
        const caps = s.capabilities(auth.user);
        if (video && !caps.ai.kinds.video) throw new ToolError("AI import is not enabled for this account");
        const folderIds = this.validFolders(sp.id, args.folder_ids);
        try {
          const res = await this.imports.create(
            auth.user,
            {
              spaceId: sp.id,
              locale: (args.locale as string | undefined) ?? auth.user.locale,
              units: args.units as "metric" | "imperial" | undefined,
              input: { kind: video ? "video" : "url", url: n.url },
              // Without AI, URLs are only tried with structured data.
              options: { ai: caps.ai.kinds.urlFallback, hint: (args.hint as string | undefined) ?? null, save },
              collectionIds: folderIds,
            },
            null,
          );
          const job = res.job as { id: string; status: string; cached: boolean };
          return { job_id: job.id, status: job.status, cached: job.cached, estimated_seconds: video ? 120 : 15 };
        } catch (e) {
          if (e instanceof HttpError && e.code === "quota_exceeded") throw new ToolError("The daily AI import limit for this account has been reached. Try again tomorrow.");
          if (e instanceof HttpError && e.code === "ai_not_allowed") throw new ToolError("AI import is not enabled for this account");
          throw e;
        }
      }

      case "create_upload": {
        if (!this.imports) throw new ToolError("Uploads are not available on this server");
        const kind = args.kind as "image" | "archive";
        try {
          // Local storage: the PUT goes to the server itself, on the public MCP address when there is one (cloud clients
          // cannot reach a private PUBLIC_URL; the gate lets the signed upload path through).
          const base = s.config.mcpPublicUrl ?? undefined;
          const u = this.imports.uploads.create(auth.user.id, { kind, contentType: String(args.content_type), size: Number(args.size), filename: (args.filename as string | undefined) ?? null }, base);
          const max = kind === "archive" ? s.config.archiveMaxBytes : 15 * 1024 * 1024;
          return { upload_id: u.uploadId, put_url: u.putUrl, method: "PUT", headers: u.headers, expires_at: new Date(u.expiresAt).toISOString(), max_bytes: max };
        } catch (e) {
          if (e instanceof HttpError) {
            if (e.code === "payload_too_large")
              throw new ToolError(kind === "archive" ? `The file is larger than this server's limit for exports (${s.config.archiveMaxBytes} bytes). Split the export into several zip files and import them one after another.` : "Images can be at most 15 MB.");
            if (e.code === "unsupported_media") throw new ToolError(kind === "image" ? "Unsupported image type: use image/jpeg, image/png, image/webp or image/heic." : "Unsupported export type: use application/zip, application/json or application/octet-stream.");
            if (e.code === "quota_exceeded") throw new ToolError("The daily upload limit for this account has been reached. Try again tomorrow.");
          }
          throw e;
        }
      }

      case "import_archive": {
        if (!this.imports) throw new ToolError("Server-side import is not available on this server");
        const sp = this.space(auth, args.space_id, "editor");
        const id = String(args.upload_id).toLowerCase();
        const row = /^[0-9a-f-]{36}$/.test(id) ? this.imports.uploads.get(id) : null;
        if (!row || row.user_id !== auth.user.id) throw new ToolError(`Upload "${args.upload_id}" not found (create it with create_upload)`);
        if (row.kind !== "archive") throw new ToolError(`Upload "${args.upload_id}" is not an archive upload`);
        const folderIds = this.validFolders(sp.id, args.folder_ids);
        try {
          await this.imports.uploads.complete(auth.user.id, id);
          s.limiter.hit(`archive-imports:${auth.user.id}`, 20, 86_400_000);
          const job = this.imports.archives.create(auth.user, sp.id, { uploadId: id, collectionIds: folderIds });
          return { job_id: job.id, status: job.status };
        } catch (e) {
          if (e instanceof HttpError) throw new ToolError(e.code === "rate_limited" ? "Too many imports for this account right now (at most 2 at a time and 20 a day). Wait for the running ones to finish and try again." : uploadErrorEn(e.code));
          throw e;
        }
      }

      case "get_import_status": {
        if (!this.imports) throw new ToolError("Server-side import is not available on this server");
        const archive = this.archiveStatus(auth, String(args.job_id).toLowerCase());
        if (archive) return archive;
        let job: Json;
        try {
          job = this.imports.get(auth.user, String(args.job_id).toLowerCase()) as Json;
        } catch {
          throw new ToolError(`Import job "${args.job_id}" not found`);
        }
        if (!(auth.oauth?.spaceIds ?? []).includes(job.spaceId)) throw new ToolError(`Import job "${args.job_id}" not found`);
        const result = job.result as { recipe?: PankoRecipe; recipeId?: string | null; warnings?: string[] } | null;
        const recipeId = result?.recipeId ?? null;
        return {
          status: job.status,
          stage: job.stage ?? null,
          progress: job.progress,
          recipe_id: recipeId,
          recipe_url: recipeId ? this.recipeUrl(job.spaceId, recipeId) : null,
          ...(job.status === "done" && !recipeId && result?.recipe ? { recipe: result.recipe } : {}),
          warnings: result?.warnings ?? [],
          error: job.error ? { code: job.error.code, message: errorMessageEn(job.error.code, job.error.message) } : null,
        };
      }
    }
  }
}

function uploadErrorEn(code: string): string {
  const m: Record<string, string> = {
    invalid_request: "The upload is not complete: PUT the file to put_url first (exact size and Content-Type), or create a new upload if it expired.",
    not_found: "Upload not found (create it with create_upload).",
    unknown_format: "The file is not an export Panko can read.",
  };
  return m[code] ?? `Upload failed (${code})`;
}

function errorMessageEn(code: string, fallback: string): string {
  const m: Record<string, string> = {
    not_a_recipe: "No recipe was found in that content.",
    fetch_failed: "The page could not be downloaded.",
    blocked_url: "That address is not allowed.",
    too_large: "The content is too large.",
    timeout: "The import took too long.",
    unsupported_media: "Unsupported content type.",
    video_unavailable: "The video could not be read on the server.",
    video_import_unavailable: "Only YouTube videos can be imported from a link, and only when the server has Gemini configured. TikTok and Instagram videos are imported from the Panko mobile apps.",
    extraction_failed: "The recipe could not be extracted.",
    ai_not_allowed: "The page has no structured recipe data and AI import is not enabled for this account.",
    quota_exceeded: "The daily AI import limit has been reached.",
    canceled: "The import was canceled.",
    internal: "Internal error while importing.",
  };
  return m[code] ?? fallback;
}

export type { UserRow };

const mealName = (m: MealSection): string => m.title ?? MEAL_NAMES[m.builtin ?? ""] ?? "";
const mealNameOf = (sections: readonly MealSection[], meal: string | null): string | null => {
  const m = mealSectionOf(sections, meal);
  return m ? mealName(m) : null;
};
/** a meal argument (section ref, id or name) → what the entry stores; null/absent = no section */
function findMeal(sections: readonly MealSection[], arg: string | null | undefined): string | null {
  if (arg === undefined || arg === null) return null;
  const key = String(arg).trim().toLowerCase();
  const found = mealSectionOf(sections, key) ?? sections.find((m) => mealName(m).trim().toLowerCase() === key);
  if (!found) throw new ToolError(`Unknown meal section "${String(arg)}". Sections: ${sections.map((m) => `${m.ref} (${mealName(m)})`).join(", ")}`);
  return found.ref;
}

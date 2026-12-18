/** Development data (`cli seed-dev`): test users, a shared space and sample recipes. */
import { toSections } from "@panko/core/domain";
import { uuidv5 } from "@panko/core/sync";
import { isPrivateHostUrl } from "./config";
import type { Services } from "./services";

export const SEED_PASSWORD = "panko-dev-123";
const NS = "6f1c2b8e-4d3a-5e7f-9a0b-1c2d3e4f5a6b";

const RECIPES = [
  {
    title: "Tortilla de patatas",
    summary: "La clásica, jugosa por dentro.",
    servings: 4,
    prep: "PT15M",
    cook: "PT25M",
    ingredients: ["600 g de patatas", "6 huevos", "1 cebolla", "200 ml de aceite de oliva", "Sal"],
    steps: ["Pela y corta las patatas en láminas finas.", "Pocha las patatas y la cebolla en el aceite a fuego medio 20 minutos.", "Bate los huevos con sal, mezcla con las patatas escurridas y cuaja por ambos lados."],
    tags: ["Cena"],
  },
  {
    title: "Gazpacho andaluz",
    summary: "Fresquito para el verano.",
    servings: 6,
    prep: "PT20M",
    cook: null,
    ingredients: ["1 kg de tomates maduros", "1 pimiento verde", "1 pepino", "1 diente de ajo", "50 ml de aceite de oliva", "2 cdas de vinagre de Jerez", "Sal"],
    steps: ["Trocea las verduras.", "Tritura todo con el aceite, el vinagre y la sal.", "Cuela y enfría al menos 2 horas."],
    tags: ["Verano"],
  },
  {
    title: "Bizcocho de yogur",
    summary: "El de toda la vida, con el vaso de yogur como medida.",
    servings: 8,
    prep: "PT10M",
    cook: "PT35M",
    ingredients: ["1 yogur natural", "3 huevos", "2 vasos de harina", "1 vaso de azúcar", "½ vaso de aceite de girasol", "1 sobre de levadura química"],
    steps: ["Precalienta el horno a 180 °C.", "Mezcla los huevos con el azúcar, añade el yogur y el aceite.", "Incorpora la harina con la levadura y hornea 35 minutos."],
    tags: ["Postre"],
  },
];

export interface SeedResult {
  users: { email: string; role: string }[];
  sharedSpaceId: string;
  password: string;
}

/** Creates (or completes) the development data. Idempotent. */
export async function seedDev(s: Services, opts: { force?: boolean } = {}): Promise<SeedResult> {
  if (!opts.force && !isPrivateHostUrl(s.config.publicUrl)) throw new Error("seed-dev solo con PUBLIC_URL local (usa --force si de verdad lo quieres)");
  const ensure = async (email: string, name: string, admin: boolean) =>
    s.accounts.userByEmail(email) ?? (await s.accounts.createUser({ email, name, password: SEED_PASSWORD, isAdmin: admin, verified: true }));
  const admin = await ensure("admin@panko.test", "Admin", true);
  const ana = await ensure("ana@panko.test", "Ana", false);
  const luis = await ensure("luis@panko.test", "Luis", false);
  s.db.query("UPDATE users SET ai_access = 'allow' WHERE id = ?1").run(ana.id);

  const sharedId = uuidv5(NS, "seed-shared-space");
  if (!s.accounts.space(sharedId)) {
    const t = Date.now();
    s.db.transaction(() => {
      s.db.query("INSERT INTO spaces (id, name, kind, epoch, seq, gc_seq, created_by, created_at) VALUES (?1, 'Recetario familiar', 'shared', ?2, 0, 0, ?3, ?4)").run(sharedId, uuidv5(NS, "seed-epoch"), ana.id, t);
      s.db.query("INSERT INTO memberships (space_id, user_id, role, joined_at) VALUES (?1, ?2, 'owner', ?3), (?1, ?4, 'editor', ?3), (?1, ?5, 'viewer', ?3)").run(sharedId, ana.id, t, luis.id, admin.id);
    })();
  }

  const write = (spaceId: string, personal: string, list: typeof RECIPES) => {
    const tagIds = new Map<string, string>();
    for (const r of list) {
      for (const tag of r.tags) {
        if (tagIds.has(tag)) continue;
        const id = uuidv5(NS, `${spaceId}:tag:${tag}`);
        tagIds.set(tag, id);
        if (!s.records.getRecord(spaceId, "tag", id)) s.records.write(spaceId, "tag", id, { name: tag, createdAt: Date.now(), deleted: false }, { updatedBy: ana.id, personalSpaceId: personal });
      }
      const id = uuidv5(NS, `${spaceId}:recipe:${r.title}`);
      if (s.records.getRecord(spaceId, "recipe", id)) continue;
      s.records.write(
        spaceId,
        "recipe",
        id,
        {
          title: r.title,
          summary: r.summary,
          language: "es",
          yield: { servings: r.servings, text: null },
          prepTime: r.prep,
          cookTime: r.cook,
          ingredients: toSections(r.ingredients, "ingredients"),
          steps: toSections(r.steps, "steps"),
          tagIds: r.tags.map((t) => tagIds.get(t)!),
          createdAt: Date.now(),
          deleted: false,
        },
        { updatedBy: ana.id, personalSpaceId: personal },
      );
    }
  };
  write(ana.personal_space_id, ana.personal_space_id, RECIPES.slice(0, 2));
  write(sharedId, ana.personal_space_id, RECIPES);
  return {
    users: [
      { email: admin.email, role: "admin (viewer in the shared space)" },
      { email: ana.email, role: "AI allowed; owner of the shared space" },
      { email: luis.email, role: "editor of the shared space" },
    ],
    sharedSpaceId: sharedId,
    password: SEED_PASSWORD,
  };
}

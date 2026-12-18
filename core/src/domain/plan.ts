/**
 * Meal plan helpers shared by every client: "Generate week" fills each empty day of a week (from today on) with a
 * random dinner, picked from the whole library or from one folder or tag. Days are local `yyyy-MM-dd` keys
 * (mealPlanEntry.day), so they compare as strings.
 */

/** where Generate week picks recipes from */
export type PlanPoolFilter = { kind: "all" } | { kind: "collection"; id: string } | { kind: "tag"; id: string };

export type PlanPoolRecipe = { id: string; collectionIds?: readonly string[] | null; tagIds?: readonly string[] | null };

/** the recipes Generate week may use with `filter` */
export function planPool<R extends PlanPoolRecipe>(recipes: readonly R[], filter: PlanPoolFilter): R[] {
  switch (filter.kind) {
    case "collection":
      return recipes.filter((r) => (r.collectionIds ?? []).includes(filter.id));
    case "tag":
      return recipes.filter((r) => (r.tagIds ?? []).includes(filter.id));
    default:
      return [...recipes];
  }
}

/** the days of `days` that Generate week fills: not before `today` and with nothing planned (recipe or note) */
export function emptyPlanDays(days: readonly string[], today: string, existing: readonly { day: string }[]): string[] {
  const busy = new Set(existing.map((e) => e.day));
  return days.filter((d) => d >= today && !busy.has(d));
}

function shuffled<T>(list: readonly T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export type GenerateWeekInput<R extends PlanPoolRecipe> = {
  /** the week's days (`yyyy-MM-dd`) */
  days: readonly string[];
  /** today (`yyyy-MM-dd`): earlier days are never filled */
  today: string;
  /** the week's entries: a day with any entry is left alone; their recipes are used last */
  existing: readonly { day: string; recipeId?: string | null }[];
  /** the recipes to pick from (see `planPool`) */
  pool: readonly R[];
  /** for tests; defaults to Math.random */
  random?: () => number;
};

/**
 * One random recipe per empty day, in day order. Recipes already planned that week are avoided while others remain;
 * no recipe repeats until the pool runs out, and then it is shuffled again. Empty when the pool is empty or no day
 * is free (use `emptyPlanDays` to tell those apart).
 */
export function generateWeek<R extends PlanPoolRecipe>({ days, today, existing, pool, random = Math.random }: GenerateWeekInput<R>): { day: string; recipe: R }[] {
  const free = emptyPlanDays(days, today, existing);
  if (!free.length || !pool.length) return [];
  const used = new Set(existing.map((e) => e.recipeId).filter((id): id is string => !!id));
  let bag = shuffled(
    pool.filter((r) => !used.has(r.id)),
    random,
  );
  const out: { day: string; recipe: R }[] = [];
  for (const day of free) {
    if (!bag.length) bag = shuffled(pool, random);
    out.push({ day, recipe: bag.shift()! });
  }
  return out;
}

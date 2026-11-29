"use client";

/**
 * Diet plans: a gym's weekly meal plans, and which plan each gym membership follows.
 *
 *   /diet-plans/                                   list (status, search, paging), create
 *   /diet-plans/{id}/                              detail, PUT/PATCH (copy-on-revise once published), delete
 *   /diet-plans/{id}/publish/                      draft → published
 *   /members/{member_id}/diet-plans/               one membership's assignments (current and past)
 *   /members/{member_id}/diet-plans/assign/        assign a published plan (replaces the current one)
 *   /members/{member_id}/diet-plans/{id}/end/      end an assignment early
 *   /me/diet-plans/                                the signed-in person's plans, across every gym they belong to
 *
 * Rules the server enforces, mirrored here so the screens can explain them before a request fails:
 *  - one row per weekday (1 = Monday … 7 = Sunday);
 *  - editing a **published** plan never changes it: the server saves a new draft copy (new id,
 *    `source_plan_id` → the original) and members keep the plan they were given;
 *  - only published plans can be assigned, and only to members of the plan's own gym;
 *  - a membership follows one plan at a time; assigning a new one ends the current one;
 *  - a plan anyone has ever been assigned can't be deleted (409).
 *
 * The gym is taken from the gym-context token, so no `gym_id` is sent. Hand-written: these routes are newer
 * than the committed OpenAPI document.
 */
import { request } from "./http";

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export const dayName = (d: number) => WEEKDAYS[d - 1] ?? `Day ${d}`;

export interface MealItem {
  id?: string;
  food_name: string;
  /** Decimal strings, as the API sends them ("150.00"). */
  serving_quantity: string;
  serving_unit: string;
  calories_kcal: string | null;
  protein_g: string | null;
  carbs_g: string | null;
  fat_g: string | null;
  sort_order: number;
  notes: string | null;
}

export interface Meal {
  id?: string;
  name: string;
  /** "HH:MM:SS", or null. */
  suggested_time: string | null;
  sort_order: number;
  notes: string | null;
  items: MealItem[];
}

export interface PlanDay {
  id?: string;
  /** 1 = Monday … 7 = Sunday. */
  day_of_week: number;
  day_name?: string;
  meals_count?: number;
  total_calories_kcal?: string | null;
  total_protein_g?: string | null;
  total_carbs_g?: string | null;
  total_fat_g?: string | null;
  meals: Meal[];
}

export interface DietPlan {
  id: string;
  gym_id: string;
  created_by_user_id: string | null;
  created_by_user_name: string | null;
  /** The published plan this draft was revised from. */
  source_plan_id: string | null;
  name: string;
  description: string | null;
  is_published: boolean;
  published_at: string | null;
  days_count: number;
  meals_count: number;
  active_assignments_count: number;
  created_at: string;
  updated_at: string;
  /** Only on the detail response; the list leaves it out. */
  days?: PlanDay[];
}

export interface Assignment {
  id: string;
  gym_id: string;
  gym_name: string;
  gym_membership_id: string;
  member_name: string;
  diet_plan_id: string;
  diet_plan_name: string;
  diet_plan_description: string | null;
  diet_plan_published_at: string | null;
  assigned_by_user_id: string | null;
  assigned_by_user_name: string | null;
  starts_on: string;
  ends_on: string | null;
  ended_at: string | null;
  is_active: boolean;
  notes: string | null;
  created_at: string;
  days: PlanDay[];
}

/** What create and update send: the plan and its whole week. */
export type PlanInput = { name: string; description: string | null; days: PlanDay[] };

// ---------------------------------------------------------------- reading

const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
const dec = (v: unknown) => (v == null || v === "" ? null : String(v));

const itemOf = (raw: unknown): MealItem => {
  const o = obj(raw);
  return {
    id: str(o.id) ?? undefined,
    food_name: String(o.food_name ?? ""),
    serving_quantity: dec(o.serving_quantity) ?? "",
    serving_unit: String(o.serving_unit ?? ""),
    calories_kcal: dec(o.calories_kcal),
    protein_g: dec(o.protein_g),
    carbs_g: dec(o.carbs_g),
    fat_g: dec(o.fat_g),
    sort_order: Number(o.sort_order ?? 0),
    notes: str(o.notes),
  };
};

const mealOf = (raw: unknown): Meal => {
  const o = obj(raw);
  return { id: str(o.id) ?? undefined, name: String(o.name ?? ""), suggested_time: str(o.suggested_time), sort_order: Number(o.sort_order ?? 0), notes: str(o.notes), items: list(o.items).map(itemOf) };
};

const dayOf = (raw: unknown): PlanDay => {
  const o = obj(raw);
  const d = Number(o.day_of_week);
  return {
    id: str(o.id) ?? undefined,
    day_of_week: d,
    day_name: str(o.day_name) ?? dayName(d),
    meals_count: Number(o.meals_count ?? list(o.meals).length),
    total_calories_kcal: dec(o.total_calories_kcal),
    total_protein_g: dec(o.total_protein_g),
    total_carbs_g: dec(o.total_carbs_g),
    total_fat_g: dec(o.total_fat_g),
    meals: list(o.meals).map(mealOf),
  };
};

const daysOf = (v: unknown) => list(v).map(dayOf).filter((d) => d.day_of_week >= 1 && d.day_of_week <= 7).sort((a, b) => a.day_of_week - b.day_of_week);

const planOf = (raw: unknown): DietPlan => {
  const o = obj(raw);
  return {
    id: String(o.id ?? ""),
    gym_id: String(o.gym_id ?? ""),
    created_by_user_id: str(o.created_by_user_id),
    created_by_user_name: str(o.created_by_user_name),
    source_plan_id: str(o.source_plan_id),
    name: String(o.name ?? ""),
    description: str(o.description),
    is_published: o.is_published === true || !!str(o.published_at),
    published_at: str(o.published_at),
    days_count: Number(o.days_count ?? 0),
    meals_count: Number(o.meals_count ?? 0),
    active_assignments_count: Number(o.active_assignments_count ?? 0),
    created_at: String(o.created_at ?? ""),
    updated_at: String(o.updated_at ?? ""),
    days: Array.isArray(o.days) ? daysOf(o.days) : undefined,
  };
};

const assignmentOf = (raw: unknown): Assignment => {
  const o = obj(raw);
  return {
    id: String(o.id ?? ""),
    gym_id: String(o.gym_id ?? ""),
    gym_name: String(o.gym_name ?? ""),
    gym_membership_id: String(o.gym_membership_id ?? ""),
    member_name: String(o.member_name ?? ""),
    diet_plan_id: String(o.diet_plan_id ?? ""),
    diet_plan_name: String(o.diet_plan_name ?? ""),
    diet_plan_description: str(o.diet_plan_description),
    diet_plan_published_at: str(o.diet_plan_published_at),
    assigned_by_user_id: str(o.assigned_by_user_id),
    assigned_by_user_name: str(o.assigned_by_user_name),
    starts_on: String(o.starts_on ?? ""),
    ends_on: str(o.ends_on),
    ended_at: str(o.ended_at),
    is_active: o.is_active === true,
    notes: str(o.notes),
    created_at: String(o.created_at ?? ""),
    days: daysOf(o.days),
  };
};

/** Lists come back either bare or in the paginated envelope. */
const rowsOf = (raw: unknown) => (Array.isArray(raw) ? raw : list(obj(raw).results));

// ---------------------------------------------------------------- plans

export type PlanStatus = "all" | "draft" | "published";

export async function listPlans(opts: { status?: PlanStatus; search?: string; page?: number; pageSize?: number } = {}) {
  const raw = await request<unknown>("GET", "/api/v1/diet-plans/", {
    query: { status: opts.status ?? "all", search: opts.search?.trim() || undefined, page: opts.page ?? 1, page_size: opts.pageSize ?? 100 },
  });
  const env = obj(raw);
  const plans = rowsOf(raw).map(planOf);
  return { plans, count: Number(env.count ?? plans.length), hasMore: !!env.next };
}

export const getPlan = async (id: string) => planOf(await request<unknown>("GET", `/api/v1/diet-plans/${encodeURIComponent(id)}/`));

export const createPlan = async (input: PlanInput, publish = false) =>
  planOf(await request<unknown>("POST", "/api/v1/diet-plans/", { body: { ...toBody(input), publish } }));

/**
 * A full update. For a draft the same plan comes back; for a published plan the server leaves it alone and
 * returns a **new draft copy** — check `id` / `source_plan_id` on the result.
 */
export const updatePlan = async (id: string, input: PlanInput) =>
  planOf(await request<unknown>("PUT", `/api/v1/diet-plans/${encodeURIComponent(id)}/`, { body: toBody(input) }));

export const publishPlan = async (id: string) => planOf(await request<unknown>("POST", `/api/v1/diet-plans/${encodeURIComponent(id)}/publish/`));

/** 409 once anyone has been assigned the plan. */
export const deletePlan = (id: string) => request<unknown>("DELETE", `/api/v1/diet-plans/${encodeURIComponent(id)}/`);

// ---------------------------------------------------------------- a member's assignments (gym side)

const memberBase = (memberId: string) => `/api/v1/members/${encodeURIComponent(memberId)}/diet-plans`;

/** Newest first, the server's order; `activeOnly` keeps just the one in effect today. */
export const memberAssignments = async (memberId: string, activeOnly = false) =>
  rowsOf(await request<unknown>("GET", `${memberBase(memberId)}/`, { query: { active_only: activeOnly || undefined } })).map(assignmentOf);

export const memberAssignment = async (memberId: string, assignmentId: string) =>
  assignmentOf(await request<unknown>("GET", `${memberBase(memberId)}/${encodeURIComponent(assignmentId)}/`));

export type AssignInput = { diet_plan_id: string; starts_on?: string; ends_on?: string | null; notes?: string | null };

export const assignPlan = async (memberId: string, input: AssignInput) =>
  assignmentOf(await request<unknown>("POST", `${memberBase(memberId)}/assign/`, {
    body: { diet_plan_id: input.diet_plan_id, starts_on: input.starts_on || undefined, ends_on: input.ends_on || null, notes: input.notes?.trim() || null },
  }));

/** Without a date the server ends it today (or on its start date, if that is still ahead). */
export const endAssignment = async (memberId: string, assignmentId: string, endsOn?: string) =>
  assignmentOf(await request<unknown>("POST", `${memberBase(memberId)}/${encodeURIComponent(assignmentId)}/end/`, { body: endsOn ? { ends_on: endsOn } : {} }));

// ---------------------------------------------------------------- my own plans

/** Every gym's plan for the signed-in person. `activeOnly` defaults to true on the server too. */
export const myPlans = async (activeOnly = true) =>
  rowsOf(await request<unknown>("GET", "/api/v1/me/diet-plans/", { query: { active_only: activeOnly } })).map(assignmentOf);

export const myPlan = async (assignmentId: string) => assignmentOf(await request<unknown>("GET", `/api/v1/me/diet-plans/${encodeURIComponent(assignmentId)}/`));

// ---------------------------------------------------------------- editing helpers

export const blankItem = (): MealItem => ({ food_name: "", serving_quantity: "", serving_unit: "g", calories_kcal: null, protein_g: null, carbs_g: null, fat_g: null, sort_order: 0, notes: null });
export const blankMeal = (name = "Breakfast"): Meal => ({ name, suggested_time: null, sort_order: 0, notes: null, items: [blankItem()] });
export const blankPlan = (): PlanInput => ({ name: "", description: null, days: [] });

const blank = (v: string | null) => (v == null || !String(v).trim() ? null : String(v).trim());
/** "8:00" or "08:00" → "08:00:00", as the API wants. */
const timeOf = (v: string | null) => {
  const t = blank(v);
  if (!t) return null;
  const [h = "0", m = "0", s = "0"] = t.split(":");
  return [h, m, s].map((x) => x.padStart(2, "0")).join(":");
};

/** The API takes at most 2 decimal places; "1.234" → "1.23". Anything unparseable is left for validation. */
const dec2 = (v: string | null) => {
  const t = blank(v);
  if (t == null) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n.toFixed(2) : t;
};

/** Strips ids and totals the server computes, renumbers sort orders, and drops empty rows. */
function toBody(input: PlanInput) {
  return {
    name: input.name.trim(),
    description: blank(input.description),
    days: [...input.days].sort((a, b) => a.day_of_week - b.day_of_week).map((d) => ({
      day_of_week: d.day_of_week,
      meals: d.meals.map((m, mi) => ({
        name: m.name.trim(),
        suggested_time: timeOf(m.suggested_time),
        sort_order: mi,
        notes: blank(m.notes),
        items: m.items.filter((i) => i.food_name.trim()).map((i, ii) => ({
          food_name: i.food_name.trim(),
          serving_quantity: dec2(i.serving_quantity) ?? "",
          serving_unit: i.serving_unit.trim(),
          calories_kcal: dec2(i.calories_kcal),
          protein_g: dec2(i.protein_g),
          carbs_g: dec2(i.carbs_g),
          fat_g: dec2(i.fat_g),
          sort_order: ii,
          notes: blank(i.notes),
        })),
      })),
    })),
  };
}

/** The problems the server would reject, said in the screen's words. */
export function validatePlan(p: PlanInput): string[] {
  const errs: string[] = [];
  if (!p.name.trim()) errs.push("Give the plan a name.");
  if (p.name.length > 255) errs.push("The name is over 255 characters.");
  const seen = new Set<number>();
  for (const d of p.days) {
    if (d.day_of_week < 1 || d.day_of_week > 7) errs.push("Each day must be Monday to Sunday.");
    if (seen.has(d.day_of_week)) errs.push(`${dayName(d.day_of_week)} is in the plan twice.`);
    seen.add(d.day_of_week);
    d.meals.forEach((m, mi) => {
      const where = `${dayName(d.day_of_week)}, meal ${mi + 1}`;
      if (!m.name.trim()) errs.push(`${where}: give the meal a name.`);
      for (const i of m.items) {
        if (!i.food_name.trim()) continue;
        const q = Number(i.serving_quantity);
        if (!i.serving_quantity.trim() || !Number.isFinite(q) || q <= 0) errs.push(`${where}: “${i.food_name}” needs a quantity above 0.`);
        if (!i.serving_unit.trim()) errs.push(`${where}: “${i.food_name}” needs a unit.`);
        for (const [k, label] of [["calories_kcal", "calories"], ["protein_g", "protein"], ["carbs_g", "carbs"], ["fat_g", "fat"]] as const) {
          const v = i[k];
          if (v != null && String(v).trim() && !(Number(v) >= 0)) errs.push(`${where}: “${i.food_name}” ${label} can't be negative.`);
        }
      }
    });
  }
  return [...new Set(errs)];
}

/** A plan as the editor holds it. */
export const inputOf = (p: DietPlan): PlanInput => ({ name: p.name, description: p.description, days: structuredClone(p.days ?? []) });

/** "155.00" → "155", "1.10" → "1.1". */
export const fmtNum = (v: string | null | undefined) => (v == null || v === "" ? null : String(Number(v)));

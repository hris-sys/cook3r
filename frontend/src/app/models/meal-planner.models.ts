export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'] as const;

export type MealType = (typeof MEAL_TYPES)[number];

export const MEAL_SLOTS = MEAL_TYPES;

export type MealSlot = MealType;

export interface RecipeCategory {
  type: MealType;
  label: string;
  icon: string;
}

export const RECIPE_CATEGORIES: ReadonlyArray<RecipeCategory> = [
  { type: 'breakfast', label: 'Breakfast', icon: '🍳' },
  { type: 'lunch', label: 'Lunch', icon: '🥗' },
  { type: 'dinner', label: 'Dinner', icon: '🍲' },
  { type: 'snack', label: 'Snacks', icon: '🍎' },
];

export interface Recipe {
  id: number;
  name: string;
  description: string | null;
  meal_type: MealType;
  total_servings: number;
  emoji: string | null;
  planned_meal_count: number;
  carbs_grams: number;
  protein_grams: number;
  fat_grams: number;
  fiber_grams: number;
  carbs_per_serving: number;
  protein_per_serving: number;
  fat_per_serving: number;
  fiber_per_serving: number;
}

export interface RecipePayload {
  name: string;
  total_servings: number;
  meal_type: MealType;
  emoji: string | null;
  carbs_grams: number;
  protein_grams: number;
  fat_grams: number;
  fiber_grams: number;
}

export interface MealPlanEntry {
  id: number;
  date: string;
  slot: MealSlot;
  recipe_id: number;
  recipe: Recipe;
}

export interface MealPlanResponse {
  week_start: string;
  week_end: string;
  entries: MealPlanEntry[];
}

export interface MealPlanMovePayload {
  origin_date: string;
  origin_slot: MealSlot;
  target_date: string;
  target_slot: MealSlot;
}

export interface MealPlanMoveResponse {
  target: MealPlanEntry;
  origin: MealPlanEntry | null;
}

export interface MealPlanWeekEntryInput {
  date: string;
  slot: MealSlot;
  recipe_id: number;
}

export interface MealPlanWeekApplyPayload {
  week_start: string;
  entries: MealPlanWeekEntryInput[];
}

export interface PlannerDay {
  date: Date;
  dateKey: string;
  weekday: string;
  dayNumber: number;
  month: string;
  isToday: boolean;
}

export interface PlannerDropListData {
  kind: 'slot';
  date: string;
  slot: MealSlot;
}

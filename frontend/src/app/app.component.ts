import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  HostListener,
  OnInit,
  ViewChild,
  inject,
} from '@angular/core';
import {
  CdkDrag,
  CdkDragDrop,
  CdkDropList,
  DragDropModule,
} from '@angular/cdk/drag-drop';
import { FormsModule, NgForm } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { finalize } from 'rxjs/operators';

import { MealPlannerApiService } from './core/meal-planner-api.service';
import {
  MEAL_SLOTS,
  MealPlanEntry,
  MealSlot,
  MealType,
  PlannerDay,
  Recipe,
  RecipePayload,
} from './models/meal-planner.models';

type DragPayload =
  | { kind: 'recipe'; recipe: Recipe }
  | {
      kind: 'entry';
      recipe: Recipe;
      originDate: string;
      originSlot: MealSlot;
    };

type RecipeFormMode = 'create' | 'edit';
type CalendarView = 'grid' | 'list';

interface RecipeDraft {
  name: string;
  total_servings: number | null;
  meal_type: MealType;
  emoji: string;
}

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, DragDropModule, FormsModule],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent implements OnInit {
  private readonly api = inject(MealPlannerApiService);

  @ViewChild('recipeFormRef') private recipeForm?: NgForm;

  readonly mealSlots = MEAL_SLOTS;
  readonly recipeCategories: ReadonlyArray<{
    type: MealType;
    label: string;
    icon: string;
  }> = [
    { type: 'breakfast', label: 'Breakfast', icon: '🍳' },
    { type: 'lunch', label: 'Lunch', icon: '🥗' },
    { type: 'dinner', label: 'Dinner', icon: '🍲' },
    { type: 'snack', label: 'Snacks', icon: '🍎' },
  ];
  readonly slotMeta: Record<MealSlot, { label: string; icon: string }> = {
    breakfast: { label: 'Breakfast', icon: '☼' },
    lunch: { label: 'Lunch', icon: '◒' },
    dinner: { label: 'Dinner', icon: '☾' },
    snack: { label: 'Snack', icon: '✦' },
  };
  readonly emojiPresets = [
    '🍳',
    '🥞',
    '🥣',
    '🥐',
    '🥗',
    '🥪',
    '🍜',
    '🍝',
    '🍲',
    '🍛',
    '🌮',
    '🍎',
  ] as const;

  weekStart = this.startOfWeek(new Date());
  days: PlannerDay[] = [];
  recipes: Recipe[] = [];
  entries: MealPlanEntry[] = [];
  loading = true;
  errorMessage = '';
  busySlots = new Set<string>();
  inventoryRefreshing = false;
  activeDrag: DragPayload | null = null;
  activeDropKey = '';
  selectedRecipe: Recipe | null = null;
  activeMealType: MealType = 'breakfast';
  calendarView: CalendarView = 'grid';
  isRecipeManagerOpen = false;
  recipeFormMode: RecipeFormMode = 'create';
  editingRecipeId: number | null = null;
  recipeDraft: RecipeDraft = this.emptyRecipeDraft();
  recipeSaving = false;
  deletingRecipeId: number | null = null;
  deleteCandidateId: number | null = null;
  recipeManagementError = '';
  recipeManagementNotice = '';
  private calendarViewWasChosen = false;

  readonly canEnterRecipeLibrary = (
    drag: CdkDrag<any>,
    _drop: CdkDropList<unknown>,
  ): boolean => (drag.data as DragPayload | undefined)?.kind === 'recipe';

  readonly canEnterSlot = (
    drag: CdkDrag<any>,
    drop: CdkDropList<any>,
  ): boolean => {
    const payload = drag.data as DragPayload | undefined;
    const target = drop.data as { date?: string; slot?: MealSlot } | undefined;
    return Boolean(
      payload?.recipe &&
        target?.date &&
        target.slot &&
        !this.mealPlanMutationPending &&
        (payload.kind === 'entry' || this.hasAvailableServings(payload.recipe)),
    );
  };

  ngOnInit(): void {
    this.applyResponsiveCalendarView();
    this.setDays();
    this.loadWeek();
  }

  get weekLabel(): string {
    const end = this.addDays(this.weekStart, 6);
    const dateFormat = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
    });
    return `${dateFormat.format(this.weekStart)} – ${dateFormat.format(end)}, ${end.getFullYear()}`;
  }

  get plannedMealCount(): number {
    return this.entries.length;
  }

  get visibleRecipes(): Recipe[] {
    const recipes = this.recipes.filter(
      (recipe) => recipe.meal_type === this.activeMealType,
    );
    return [
      ...recipes.filter((recipe) => this.hasAvailableServings(recipe)),
      ...recipes.filter((recipe) => !this.hasAvailableServings(recipe)),
    ];
  }

  get availableRecipes(): Recipe[] {
    return this.visibleRecipes.filter((recipe) =>
      this.hasAvailableServings(recipe),
    );
  }

  get runOutRecipes(): Recipe[] {
    return this.visibleRecipes.filter(
      (recipe) => !this.hasAvailableServings(recipe),
    );
  }

  get activeCategoryLabel(): string {
    return this.recipeCategories.find(
      (category) => category.type === this.activeMealType,
    )?.label ?? 'Recipes';
  }

  get activeCategoryIcon(): string {
    return this.recipeCategories.find(
      (category) => category.type === this.activeMealType,
    )?.icon ?? '🍽️';
  }

  get isCurrentWeek(): boolean {
    return this.dateKey(this.weekStart) === this.dateKey(this.startOfWeek(new Date()));
  }

  get recipeFormTitle(): string {
    return this.recipeFormMode === 'edit' ? 'Edit recipe' : 'Create a recipe';
  }

  get recipeFormActionLabel(): string {
    if (this.recipeSaving) {
      return this.recipeFormMode === 'edit' ? 'Saving…' : 'Creating…';
    }
    return this.recipeFormMode === 'edit' ? 'Save changes' : 'Create recipe';
  }

  @HostListener('document:keydown.escape')
  closeRecipeManagerOnEscape(): void {
    if (this.isRecipeManagerOpen) {
      this.closeRecipeManager();
    }
  }

  @HostListener('window:resize')
  updateResponsiveCalendarView(): void {
    if (!this.calendarViewWasChosen) {
      this.applyResponsiveCalendarView();
    }
  }

  setCalendarView(view: CalendarView): void {
    this.calendarView = view;
    this.calendarViewWasChosen = true;
  }

  openRecipeManager(): void {
    this.isRecipeManagerOpen = true;
    this.startCreateRecipe();
  }

  closeRecipeManager(): void {
    this.isRecipeManagerOpen = false;
    this.startCreateRecipe();
  }

  startCreateRecipe(): void {
    this.recipeFormMode = 'create';
    this.editingRecipeId = null;
    this.setRecipeDraft(this.emptyRecipeDraft());
    this.deleteCandidateId = null;
    this.recipeManagementError = '';
    this.recipeManagementNotice = '';
  }

  startEditRecipe(recipe: Recipe): void {
    this.recipeFormMode = 'edit';
    this.editingRecipeId = recipe.id;
    this.setRecipeDraft({
      name: recipe.name,
      total_servings: recipe.total_servings,
      meal_type: recipe.meal_type,
      emoji: recipe.emoji ?? '',
    });
    this.deleteCandidateId = null;
    this.recipeManagementError = '';
    this.recipeManagementNotice = '';
  }

  chooseRecipeEmoji(emoji: string): void {
    this.recipeDraft.emoji = emoji;
  }

  clearRecipeEmoji(): void {
    this.recipeDraft.emoji = '';
  }

  mealTypeLabel(mealType: MealType): string {
    return this.recipeCategories.find((category) => category.type === mealType)
      ?.label ?? 'Recipe';
  }

  saveRecipe(isFormValid: boolean | null): void {
    const totalServings = this.recipeDraft.total_servings;
    if (
      !isFormValid ||
      this.recipeSaving ||
      totalServings === null ||
      totalServings < 0 ||
      totalServings > 100
    ) {
      return;
    }

    const payload: RecipePayload = {
      name: this.recipeDraft.name.trim(),
      total_servings: totalServings,
      meal_type: this.recipeDraft.meal_type,
      emoji: this.recipeDraft.emoji.trim() || null,
    };
    if (!payload.name) {
      return;
    }

    const isEditing =
      this.recipeFormMode === 'edit' && this.editingRecipeId !== null;
    const request = isEditing
      ? this.api.updateRecipe(this.editingRecipeId as number, payload)
      : this.api.createRecipe(payload);

    this.recipeSaving = true;
    this.recipeManagementError = '';
    this.recipeManagementNotice = '';
    request
      .pipe(finalize(() => (this.recipeSaving = false)))
      .subscribe({
        next: (savedRecipe) => {
          this.recipes = this.sortedRecipes(
            isEditing
              ? this.recipes.map((recipe) =>
                  recipe.id === savedRecipe.id ? savedRecipe : recipe,
                )
              : [...this.recipes, savedRecipe],
          );
          this.entries = this.entries.map((entry) =>
            entry.recipe_id === savedRecipe.id ||
            entry.recipe.id === savedRecipe.id
              ? {
                  ...entry,
                  recipe_id: savedRecipe.id,
                  recipe: savedRecipe,
                }
              : entry,
          );
          if (this.selectedRecipe?.id === savedRecipe.id) {
            this.selectedRecipe = this.hasAvailableServings(savedRecipe)
              ? savedRecipe
              : null;
          }
          this.activeMealType = savedRecipe.meal_type;
          this.startCreateRecipe();
          this.recipeManagementNotice = isEditing
            ? `${savedRecipe.name} was updated.`
            : `${savedRecipe.name} was added to your recipes.`;
        },
        error: (error: HttpErrorResponse) => {
          this.recipeManagementError = this.apiErrorMessage(
            error,
            `We could not ${isEditing ? 'update' : 'create'} that recipe. Please try again.`,
          );
        },
      });
  }

  requestRecipeDelete(recipeId: number): void {
    this.deleteCandidateId =
      this.deleteCandidateId === recipeId ? null : recipeId;
    this.recipeManagementError = '';
    this.recipeManagementNotice = '';
  }

  cancelRecipeDelete(): void {
    this.deleteCandidateId = null;
  }

  confirmRecipeDelete(recipe: Recipe): void {
    if (this.deletingRecipeId !== null) {
      return;
    }

    this.deletingRecipeId = recipe.id;
    this.recipeManagementError = '';
    this.recipeManagementNotice = '';
    this.api
      .deleteRecipe(recipe.id)
      .pipe(finalize(() => (this.deletingRecipeId = null)))
      .subscribe({
        next: () => {
          this.recipes = this.recipes.filter((item) => item.id !== recipe.id);
          this.entries = this.entries.filter(
            (entry) =>
              entry.recipe_id !== recipe.id && entry.recipe.id !== recipe.id,
          );
          if (this.selectedRecipe?.id === recipe.id) {
            this.selectedRecipe = null;
          }
          if (this.activeDrag?.recipe.id === recipe.id) {
            this.endDrag();
          }
          const wasBeingEdited = this.editingRecipeId === recipe.id;
          if (wasBeingEdited) {
            this.startCreateRecipe();
          } else {
            this.deleteCandidateId = null;
          }
          this.recipeManagementNotice = `${recipe.name} was deleted.`;
        },
        error: (error: HttpErrorResponse) => {
          this.recipeManagementError = this.apiErrorMessage(
            error,
            'We could not delete that recipe. Please try again.',
          );
        },
      });
  }

  previousWeek(): void {
    if (this.mealPlanMutationPending) {
      return;
    }
    this.changeWeek(-7);
  }

  nextWeek(): void {
    if (this.mealPlanMutationPending) {
      return;
    }
    this.changeWeek(7);
  }

  goToToday(): void {
    if (this.mealPlanMutationPending) {
      return;
    }
    this.weekStart = this.startOfWeek(new Date());
    this.setDays();
    this.loadWeek();
  }

  entryFor(date: string, slot: MealSlot): MealPlanEntry | undefined {
    return this.entries.find((entry) => entry.date === date && entry.slot === slot);
  }

  isBusy(date: string, slot: MealSlot): boolean {
    return this.busySlots.has(this.slotKey(date, slot));
  }

  get mealPlanMutationPending(): boolean {
    return this.busySlots.size > 0 || this.inventoryRefreshing;
  }

  recipeEmoji(recipe: Recipe): string {
    const savedEmoji = recipe.emoji?.trim();
    if (savedEmoji) {
      return savedEmoji;
    }
    const icons: Record<MealType, readonly string[]> = {
      breakfast: ['🍳', '🥞', '🥣', '🥐'],
      lunch: ['🥗', '🥙', '🥪', '🍜'],
      dinner: ['🍲', '🍝', '🍛', '🌮'],
      snack: ['🍎', '🥜', '🫐', '🍪'],
    };
    const categoryIcons = icons[recipe.meal_type];
    return categoryIcons[(recipe.id - 1) % categoryIcons.length] ?? '🍽️';
  }

  recipeCount(mealType: MealType): number {
    return this.recipes.filter((recipe) => recipe.meal_type === mealType).length;
  }

  hasAvailableServings(recipe: Recipe): boolean {
    return recipe.total_servings > 0;
  }

  servingsLeftLabel(recipe: Recipe): string {
    if (!this.hasAvailableServings(recipe)) {
      return 'Run out';
    }
    return `${recipe.total_servings} ${
      recipe.total_servings === 1 ? 'serving' : 'servings'
    } left`;
  }

  isFirstRunOutRecipe(recipe: Recipe): boolean {
    return this.runOutRecipes[0]?.id === recipe.id;
  }

  selectRecipeCategory(mealType: MealType): void {
    if (this.activeMealType === mealType) {
      return;
    }
    this.activeMealType = mealType;
    this.selectedRecipe = null;
  }

  startDrag(payload: DragPayload): void {
    if (
      this.mealPlanMutationPending ||
      (payload.kind === 'recipe' &&
        !this.hasAvailableServings(
          this.recipeById(payload.recipe.id) ?? payload.recipe,
        ))
    ) {
      return;
    }
    this.activeDrag = payload;
    this.activeDropKey = '';
    this.selectedRecipe = null;
  }

  endDrag(): void {
    this.activeDrag = null;
    this.activeDropKey = '';
  }

  enterSlot(date: string, slot: MealSlot): void {
    this.activeDropKey = this.slotKey(date, slot);
  }

  leaveSlot(date: string, slot: MealSlot): void {
    if (this.activeDropKey === this.slotKey(date, slot)) {
      this.activeDropKey = '';
    }
  }

  isActiveDrop(date: string, slot: MealSlot): boolean {
    return this.activeDropKey === this.slotKey(date, slot);
  }

  toggleRecipeSelection(recipe: Recipe): void {
    if (
      this.mealPlanMutationPending ||
      !this.hasAvailableServings(this.recipeById(recipe.id) ?? recipe)
    ) {
      return;
    }
    this.selectedRecipe = this.selectedRecipe?.id === recipe.id ? null : recipe;
  }

  clearRecipeSelection(): void {
    this.selectedRecipe = null;
  }

  placeSelectedRecipe(date: string, slot: MealSlot): void {
    if (
      !this.selectedRecipe ||
      this.mealPlanMutationPending ||
      !this.hasAvailableServings(
        this.recipeById(this.selectedRecipe.id) ?? this.selectedRecipe,
      ) ||
      this.isBusy(date, slot)
    ) {
      this.selectedRecipe = null;
      return;
    }
    const recipe = this.selectedRecipe;
    this.selectedRecipe = null;
    this.saveMeal(recipe, date, slot);
  }

  onDrop(
    event: CdkDragDrop<any, any, any>,
    targetDate: string,
    targetSlot: MealSlot,
  ): void {
    const payload = event.item.data as DragPayload | undefined;
    this.endDrag();
    if (!payload || this.mealPlanMutationPending) {
      return;
    }

    if (
      payload.kind === 'entry' &&
      payload.originDate === targetDate &&
      payload.originSlot === targetSlot
    ) {
      return;
    }

    if (payload.kind === 'entry') {
      this.moveMeal(
        payload.originDate,
        payload.originSlot,
        targetDate,
        targetSlot,
      );
      return;
    }

    this.saveMeal(payload.recipe, targetDate, targetSlot);
  }

  private saveMeal(
    recipe: Recipe,
    targetDate: string,
    targetSlot: MealSlot,
  ): void {
    if (this.mealPlanMutationPending) {
      return;
    }
    const availableRecipe = this.recipeById(recipe.id) ?? recipe;
    if (!this.hasAvailableServings(availableRecipe)) {
      this.errorMessage = `${recipe.name} has run out. Add more servings before planning it again.`;
      return;
    }

    const targetKey = this.slotKey(targetDate, targetSlot);
    const currentTarget = this.entryFor(targetDate, targetSlot);
    if (currentTarget?.recipe_id === recipe.id) {
      return;
    }

    const previousEntries = this.entries;
    const previousRecipes = this.recipes;

    this.busySlots = new Set(this.busySlots).add(targetKey);
    this.errorMessage = '';

    const inventoryChanges = [{ recipeId: recipe.id, amount: -1 }];
    if (currentTarget) {
      inventoryChanges.push({
        recipeId: currentTarget.recipe_id,
        amount: 1,
      });
    }
    this.applyInventoryChanges(inventoryChanges);

    const optimisticRecipe = this.recipeById(recipe.id) ?? availableRecipe;
    this.entries = [
      ...this.entries.filter(
        (entry) => entry.date !== targetDate || entry.slot !== targetSlot,
      ),
      {
        id: currentTarget?.id ?? -Date.now(),
        date: targetDate,
        slot: targetSlot,
        recipe_id: recipe.id,
        recipe: optimisticRecipe,
      },
    ];

    this.api
      .updateSlot(targetDate, targetSlot, recipe.id)
      .pipe(
        finalize(() => {
          const remainingBusySlots = new Set(this.busySlots);
          remainingBusySlots.delete(targetKey);
          this.busySlots = remainingBusySlots;
        }),
      )
      .subscribe({
        next: (assigned) => {
          this.entries = this.entries.filter(
            (entry) => entry.date !== targetDate || entry.slot !== targetSlot,
          );
          if (assigned) {
            this.entries = [
              ...this.entries,
              this.entryWithCurrentRecipe(assigned),
            ];
          }
          this.reconcileRecipeInventory();
        },
        error: (error: HttpErrorResponse) => {
          this.recipes = previousRecipes;
          this.entries = previousEntries;
          this.syncRecipeReferences();
          this.errorMessage = this.apiErrorMessage(
            error,
            'That change could not be saved. Please try again.',
          );
          if (error.status === 409) {
            this.reconcileRecipeInventory(
              'That meal was not added, and the latest inventory could not be refreshed. Reload to check the available servings.',
            );
          }
        },
      });
  }

  private applyResponsiveCalendarView(): void {
    this.calendarView = window.matchMedia(
      '(max-width: 899px), (pointer: coarse)',
    ).matches
      ? 'list'
      : 'grid';
  }

  private moveMeal(
    originDate: string,
    originSlot: MealSlot,
    targetDate: string,
    targetSlot: MealSlot,
  ): void {
    if (this.mealPlanMutationPending) {
      return;
    }
    const originEntry = this.entryFor(originDate, originSlot);
    if (!originEntry) {
      return;
    }

    const originKey = this.slotKey(originDate, originSlot);
    const targetKey = this.slotKey(targetDate, targetSlot);
    const affectedKeys = new Set([originKey, targetKey]);
    const isAffected = (entry: MealPlanEntry): boolean =>
      affectedKeys.has(this.slotKey(entry.date, entry.slot));
    const targetEntry = this.entryFor(targetDate, targetSlot);
    const previousEntries = this.entries;

    this.errorMessage = '';
    this.busySlots = new Set([...this.busySlots, originKey, targetKey]);
    const optimisticEntries: MealPlanEntry[] = [
      {
        ...originEntry,
        id: targetEntry?.id ?? originEntry.id,
        date: targetDate,
        slot: targetSlot,
      },
    ];
    if (targetEntry) {
      optimisticEntries.push({
        ...targetEntry,
        id: originEntry.id,
        date: originDate,
        slot: originSlot,
      });
    }
    this.entries = [
      ...this.entries.filter((entry) => !isAffected(entry)),
      ...optimisticEntries,
    ];

    this.api
      .moveMeal({
        origin_date: originDate,
        origin_slot: originSlot,
        target_date: targetDate,
        target_slot: targetSlot,
      })
      .pipe(
        finalize(() => {
          const remainingBusySlots = new Set(this.busySlots);
          affectedKeys.forEach((key) => remainingBusySlots.delete(key));
          this.busySlots = remainingBusySlots;
        }),
      )
      .subscribe({
        next: (moved) => {
          this.entries = [
            ...this.entries.filter((entry) => !isAffected(entry)),
            this.entryWithCurrentRecipe(moved.target),
          ];
          if (moved.origin) {
            this.entries = [
              ...this.entries,
              this.entryWithCurrentRecipe(moved.origin),
            ];
          }
          this.reconcileRecipeInventory();
        },
        error: () => {
          this.entries = previousEntries;
          this.errorMessage = 'That meal could not be moved. Please try again.';
        },
      });
  }

  clearSlot(date: string, slot: MealSlot): void {
    if (this.mealPlanMutationPending) {
      return;
    }

    const key = this.slotKey(date, slot);
    const previousEntry = this.entryFor(date, slot);
    if (!previousEntry) {
      return;
    }
    const previousEntries = this.entries;
    const previousRecipes = this.recipes;
    this.busySlots = new Set(this.busySlots).add(key);
    this.errorMessage = '';
    this.applyInventoryChanges([
      { recipeId: previousEntry.recipe_id, amount: 1 },
    ]);
    this.entries = this.entries.filter(
      (entry) => entry.date !== date || entry.slot !== slot,
    );
    this.api
      .updateSlot(date, slot, null)
      .pipe(
        finalize(() => {
          const remainingBusySlots = new Set(this.busySlots);
          remainingBusySlots.delete(key);
          this.busySlots = remainingBusySlots;
        }),
      )
      .subscribe({
        next: () => this.reconcileRecipeInventory(),
        error: () => {
          this.recipes = previousRecipes;
          this.entries = previousEntries;
          this.syncRecipeReferences();
          this.errorMessage = 'The meal could not be removed. Please try again.';
        },
      });
  }

  dismissError(): void {
    this.errorMessage = '';
  }

  private changeWeek(days: number): void {
    this.weekStart = this.addDays(this.weekStart, days);
    this.setDays();
    this.loadWeek();
  }

  private loadWeek(): void {
    this.loading = true;
    this.errorMessage = '';
    forkJoin({
      recipes: this.api.getRecipes(),
      plan: this.api.getMealPlan(this.dateKey(this.weekStart)),
    })
      .pipe(finalize(() => (this.loading = false)))
      .subscribe({
        next: ({ recipes, plan }) => {
          this.recipes = this.sortedRecipes(recipes);
          this.entries = plan.entries;
          this.syncRecipeReferences();
        },
        error: () => {
          this.errorMessage = 'We could not load your planner. Is the API running?';
        },
      });
  }

  private setDays(): void {
    const today = this.dateKey(new Date());
    const weekdayFormat = new Intl.DateTimeFormat('en-US', { weekday: 'short' });
    const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'short' });
    this.days = Array.from({ length: 7 }, (_, index) => {
      const date = this.addDays(this.weekStart, index);
      const dateKey = this.dateKey(date);
      return {
        date,
        dateKey,
        weekday: weekdayFormat.format(date),
        dayNumber: date.getDate(),
        month: monthFormat.format(date),
        isToday: dateKey === today,
      };
    });
  }

  private startOfWeek(value: Date): Date {
    const date = new Date(value);
    date.setHours(0, 0, 0, 0);
    const daysSinceMonday = (date.getDay() + 6) % 7;
    date.setDate(date.getDate() - daysSinceMonday);
    return date;
  }

  private addDays(value: Date, amount: number): Date {
    const date = new Date(value);
    date.setDate(date.getDate() + amount);
    return date;
  }

  private dateKey(value: Date): string {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  private slotKey(date: string, slot: MealSlot): string {
    return `${date}:${slot}`;
  }

  private emptyRecipeDraft(): RecipeDraft {
    return {
      name: '',
      total_servings: 2,
      meal_type: this.activeMealType,
      emoji: '',
    };
  }

  private setRecipeDraft(draft: RecipeDraft): void {
    this.recipeDraft = draft;
    this.recipeForm?.resetForm({
      recipeName: draft.name,
      totalServings: draft.total_servings,
      mealType: draft.meal_type,
      recipeEmoji: draft.emoji,
    });
  }

  private applyInventoryChanges(
    changes: Array<{ recipeId: number; amount: number }>,
  ): void {
    const changesByRecipe = new Map<number, number>();
    changes.forEach(({ recipeId, amount }) => {
      changesByRecipe.set(
        recipeId,
        (changesByRecipe.get(recipeId) ?? 0) + amount,
      );
    });
    this.recipes = this.sortedRecipes(
      this.recipes.map((recipe) => {
        const amount = changesByRecipe.get(recipe.id) ?? 0;
        return amount === 0
          ? recipe
          : {
              ...recipe,
              total_servings: Math.min(
                100,
                Math.max(0, recipe.total_servings + amount),
              ),
            };
      }),
    );
    this.syncRecipeReferences();
  }

  private reconcileRecipeInventory(
    refreshErrorMessage =
      'The meal was saved, but inventory could not be refreshed. Reload to check the latest servings.',
  ): void {
    this.inventoryRefreshing = true;
    this.api
      .getRecipes()
      .pipe(finalize(() => (this.inventoryRefreshing = false)))
      .subscribe({
        next: (recipes) => {
          this.recipes = this.sortedRecipes(recipes);
          this.syncRecipeReferences();
        },
        error: () => {
          this.errorMessage = refreshErrorMessage;
        },
      });
  }

  private syncRecipeReferences(): void {
    const recipesById = new Map(
      this.recipes.map((recipe) => [recipe.id, recipe] as const),
    );
    this.entries = this.entries.map((entry) => {
      const currentRecipe = recipesById.get(entry.recipe_id);
      return currentRecipe ? { ...entry, recipe: currentRecipe } : entry;
    });
    if (this.selectedRecipe) {
      const currentSelection = recipesById.get(this.selectedRecipe.id);
      this.selectedRecipe =
        currentSelection && this.hasAvailableServings(currentSelection)
          ? currentSelection
          : null;
    }
  }

  private entryWithCurrentRecipe(entry: MealPlanEntry): MealPlanEntry {
    const recipe = this.recipeById(entry.recipe_id) ?? entry.recipe;
    return { ...entry, recipe };
  }

  private recipeById(recipeId: number): Recipe | undefined {
    return this.recipes.find((recipe) => recipe.id === recipeId);
  }

  private sortedRecipes(recipes: Recipe[]): Recipe[] {
    return [...recipes].sort((first, second) =>
      first.name.localeCompare(second.name),
    );
  }

  private apiErrorMessage(error: HttpErrorResponse, fallback: string): string {
    const detail = error.error?.detail;
    return typeof detail === 'string' ? detail : fallback;
  }
}

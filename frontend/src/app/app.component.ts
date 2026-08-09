import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  ViewChild,
  inject,
} from '@angular/core';
import { A11yModule } from '@angular/cdk/a11y';
import {
  CdkDrag,
  CdkDragDrop,
  CdkDropList,
  DragDropModule,
} from '@angular/cdk/drag-drop';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDatepickerModule, MatDatepickerInputEvent } from '@angular/material/datepicker';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { forkJoin } from 'rxjs';
import { finalize } from 'rxjs/operators';

import { apiErrorMessage } from './core/api-error.util';
import { DayNutritionSummaryComponent } from './day-nutrition-summary.component';
import { MealPlannerApiService } from './core/meal-planner-api.service';
import {
  RecipeManagerDialogComponent,
  RecipeManagerDialogData,
} from './dialogs/recipe-manager-dialog.component';
import {
  WeekBulkConfirmDialogComponent,
  WeekBulkConfirmDialogData,
} from './dialogs/week-bulk-confirm-dialog.component';
import {
  MealPlanEntry,
  MealPlanWeekEntryInput,
  MealSlot,
  MealType,
  PlannerDay,
  RECIPE_CATEGORIES,
  Recipe,
} from './models/meal-planner.models';

type DragPayload =
  | { kind: 'recipe'; recipe: Recipe }
  | {
      kind: 'entry';
      recipe: Recipe;
      originDate: string;
      originSlot: MealSlot;
    };

type RecipeFilter = MealType | 'all';
type CalendarView = 'grid' | 'list';
type SlotPickerMode = 'add' | 'move';

const RECIPE_SIDEBAR_COLLAPSED_KEY = 'cooker.recipeSidebarCollapsed.v1';

interface SlotPickerState {
  mode: SlotPickerMode;
  recipeId: number;
  originDate: string | null;
  originSlot: MealSlot | null;
}

interface UndoRemovalState {
  recipeId: number;
  recipeName: string;
  date: string;
  slot: MealSlot;
}

type WeekBulkActionKind = 'copy' | 'clear' | 'undo';

interface WeekBulkAction {
  kind: WeekBulkActionKind;
  targetWeekStart: string;
  desiredEntries: MealPlanWeekEntryInput[];
  previousEntries: MealPlanWeekEntryInput[];
}

interface WeekBulkUndoState {
  label: string;
  targetWeekStart: string;
  restoreEntries: MealPlanWeekEntryInput[];
}

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    A11yModule,
    CommonModule,
    DragDropModule,
    FormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatInputModule,
    MatMenuModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    ScrollingModule,
    DayNutritionSummaryComponent,
  ],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent implements OnInit, OnDestroy {
  private readonly api = inject(MealPlannerApiService);
  private readonly dialog = inject(MatDialog);

  @ViewChild('recipeSearchInput')
  private recipeSearchInput?: ElementRef<HTMLInputElement>;

  // Schedule row order (breakfast, lunch, snack, dinner) is deliberately its
  // own sequence, independent of MEAL_SLOTS/recipeCategories.
  readonly mealSlots: readonly MealSlot[] = [
    'breakfast',
    'lunch',
    'snack',
    'dinner',
  ];
  readonly recipeCategories = RECIPE_CATEGORIES;
  readonly slotMeta: Record<MealSlot, { label: string; icon: string }> = {
    breakfast: { label: 'Breakfast', icon: '☼' },
    lunch: { label: 'Lunch', icon: '◒' },
    dinner: { label: 'Dinner', icon: '☾' },
    snack: { label: 'Snack', icon: '✦' },
  };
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
  removalDropActive = false;
  activeRecipeFilter: RecipeFilter = 'all';
  recipeSearch = '';
  isRecipeSidebarCollapsed = false;
  calendarView: CalendarView = 'grid';
  slotPicker: SlotPickerState | null = null;
  slotPickerTargetDate = '';
  slotPickerTargetSlot: MealSlot = 'breakfast';
  undoRemoval: UndoRemovalState | null = null;
  weekBulkUndo: WeekBulkUndoState | null = null;
  weekActionPending = false;
  private defaultRecipeMealType: MealType = 'breakfast';
  private calendarViewWasChosen = false;
  private slotPickerTrigger: HTMLElement | null = null;
  private undoRemovalTimer: ReturnType<typeof setTimeout> | null = null;
  private weekBulkUndoTimer: ReturnType<typeof setTimeout> | null = null;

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

  readonly canEnterRemovalZone = (
    drag: CdkDrag<any>,
    _drop: CdkDropList<unknown>,
  ): boolean =>
    !this.mealPlanMutationPending &&
    (drag.data as DragPayload | undefined)?.kind === 'entry';

  ngOnInit(): void {
    this.restoreRecipeSidebarPreference();
    this.applyResponsiveCalendarView();
    this.setDays();
    this.loadWeek();
  }

  ngOnDestroy(): void {
    this.clearUndoRemovalTimer();
    this.clearWeekBulkUndoTimer();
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
    const search = this.recipeSearch.trim().toLocaleLowerCase();
    const recipes = this.recipes.filter((recipe) => {
      const matchesCategory =
        this.activeRecipeFilter === 'all' ||
        recipe.meal_type === this.activeRecipeFilter;
      const matchesSearch =
        search.length === 0 || recipe.name.toLocaleLowerCase().includes(search);
      return matchesCategory && matchesSearch;
    });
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
    if (this.activeRecipeFilter === 'all') {
      return 'Recipes';
    }
    return this.recipeCategories.find(
      (category) => category.type === this.activeRecipeFilter,
    )?.label ?? 'Recipes';
  }

  get activeCategoryIcon(): string {
    if (this.activeRecipeFilter === 'all') {
      return '🍽️';
    }
    return this.recipeCategories.find(
      (category) => category.type === this.activeRecipeFilter,
    )?.icon ?? '🍽️';
  }

  get hasRecipeSearch(): boolean {
    return this.recipeSearch.trim().length > 0;
  }

  get isCurrentWeek(): boolean {
    return this.dateKey(this.weekStart) === this.dateKey(this.startOfWeek(new Date()));
  }

  get slotPickerRecipe(): Recipe | null {
    if (!this.slotPicker) {
      return null;
    }
    return this.recipeById(this.slotPicker.recipeId) ?? null;
  }

  get slotPickerTargetEntry(): MealPlanEntry | undefined {
    if (!this.slotPickerTargetDate) {
      return undefined;
    }
    return this.entryFor(
      this.slotPickerTargetDate,
      this.slotPickerTargetSlot,
    );
  }

  get slotPickerIsSameOrigin(): boolean {
    return Boolean(
      this.slotPicker?.mode === 'move' &&
        this.slotPicker.originDate === this.slotPickerTargetDate &&
        this.slotPicker.originSlot === this.slotPickerTargetSlot,
    );
  }

  @HostListener('document:keydown.escape')
  closeOpenOverlayOnEscape(): void {
    if (this.slotPicker) {
      this.closeSlotPicker();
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

  openAddSlotPicker(recipe: Recipe, event?: Event): void {
    const currentRecipe = this.recipeById(recipe.id) ?? recipe;
    if (
      this.mealPlanMutationPending ||
      !this.hasAvailableServings(currentRecipe)
    ) {
      return;
    }

    this.captureSlotPickerTrigger(event);
    this.slotPickerTargetDate =
      this.days.find((day) => day.isToday)?.dateKey ??
      this.days[0]?.dateKey ??
      '';
    this.slotPickerTargetSlot = currentRecipe.meal_type;
    this.slotPicker = {
      mode: 'add',
      recipeId: currentRecipe.id,
      originDate: null,
      originSlot: null,
    };
  }

  openMoveSlotPicker(entry: MealPlanEntry, event?: Event): void {
    if (this.mealPlanMutationPending) {
      return;
    }

    this.captureSlotPickerTrigger(event);
    this.slotPickerTargetDate = entry.date;
    this.slotPickerTargetSlot = entry.slot;
    this.slotPicker = {
      mode: 'move',
      recipeId: entry.recipe_id,
      originDate: entry.date,
      originSlot: entry.slot,
    };
  }

  closeSlotPicker(restoreFocus = true): void {
    const trigger = this.slotPickerTrigger;
    this.slotPicker = null;
    this.slotPickerTrigger = null;
    if (restoreFocus && trigger?.isConnected) {
      setTimeout(() => trigger.focus());
    }
  }

  confirmSlotPicker(): void {
    const picker = this.slotPicker;
    const recipe = this.slotPickerRecipe;
    if (
      !picker ||
      !recipe ||
      !this.slotPickerTargetDate ||
      this.mealPlanMutationPending ||
      this.slotPickerIsSameOrigin
    ) {
      return;
    }

    const targetDate = this.slotPickerTargetDate;
    const targetSlot = this.slotPickerTargetSlot;
    this.closeSlotPicker();

    if (
      picker.mode === 'move' &&
      picker.originDate &&
      picker.originSlot
    ) {
      this.moveMeal(
        picker.originDate,
        picker.originSlot,
        targetDate,
        targetSlot,
      );
      return;
    }

    this.saveMeal(recipe, targetDate, targetSlot);
  }

  openRecipeManager(): void {
    const ref = this.dialog.open(RecipeManagerDialogComponent, {
      data: { defaultMealType: this.defaultRecipeMealType } satisfies RecipeManagerDialogData,
      panelClass: 'recipe-manager-panel',
      maxWidth: '95vw',
      autoFocus: 'first-tabbable',
    });
    ref.afterClosed().subscribe(() => this.reconcileRecipeInventory());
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
    this.dismissUndoRemoval();
    this.weekStart = this.startOfWeek(new Date());
    this.setDays();
    this.loadWeek();
  }

  onWeekDatePicked(event: MatDatepickerInputEvent<Date>): void {
    const picked = event.value;
    if (!picked) {
      return;
    }
    this.dismissUndoRemoval();
    this.weekStart = this.startOfWeek(picked);
    this.setDays();
    this.loadWeek();
  }

  requestCopyLastWeek(): void {
    if (this.mealPlanMutationPending) {
      return;
    }
    const previousWeekKey = this.dateKey(this.addDays(this.weekStart, -7));
    const targetWeekStart = this.dateKey(this.weekStart);

    this.weekActionPending = true;
    this.errorMessage = '';
    this.api
      .getMealPlan(previousWeekKey)
      .pipe(finalize(() => (this.weekActionPending = false)))
      .subscribe({
        next: (previousWeekPlan) => {
          if (previousWeekPlan.entries.length === 0) {
            this.errorMessage = 'Last week has no planned meals to copy.';
            return;
          }
          const desiredEntries: MealPlanWeekEntryInput[] =
            previousWeekPlan.entries.map((entry) => ({
              date: this.dateKey(this.addDays(this.parseDateKey(entry.date), 7)),
              slot: entry.slot,
              recipe_id: entry.recipe_id,
            }));
          const action = {
            kind: 'copy' as const,
            targetWeekStart,
            desiredEntries,
            previousEntries: this.weekEntriesAsInput(this.entries),
          };
          if (this.entries.length > 0) {
            this.openWeekBulkConfirmDialog(action);
          } else {
            this.runWeekBulkAction(action, "Copied last week's plan.");
          }
        },
        error: (error: HttpErrorResponse) => {
          this.errorMessage = apiErrorMessage(
            error,
            'We could not load last week to copy. Please try again.',
          );
        },
      });
  }

  requestClearWeek(): void {
    if (this.mealPlanMutationPending || this.entries.length === 0) {
      return;
    }
    this.openWeekBulkConfirmDialog({
      kind: 'clear',
      targetWeekStart: this.dateKey(this.weekStart),
      desiredEntries: [],
      previousEntries: this.weekEntriesAsInput(this.entries),
    });
  }

  private openWeekBulkConfirmDialog(
    action: WeekBulkAction & { kind: 'copy' | 'clear' },
  ): void {
    const ref = this.dialog.open(WeekBulkConfirmDialogComponent, {
      data: {
        kind: action.kind,
        previousEntryCount: action.previousEntries.length,
      } satisfies WeekBulkConfirmDialogData,
      panelClass: 'week-bulk-confirm-panel',
      width: 'min(400px, calc(100vw - 48px))',
      autoFocus: 'first-tabbable',
    });
    ref.afterClosed().subscribe((confirmed: boolean | undefined) => {
      if (!confirmed) {
        return;
      }
      const label =
        action.kind === 'copy'
          ? "Copied last week's plan."
          : "Cleared this week's plan.";
      this.runWeekBulkAction(action, label);
    });
  }

  undoWeekBulkAction(): void {
    const undo = this.weekBulkUndo;
    if (!undo || this.mealPlanMutationPending) {
      return;
    }
    this.dismissWeekBulkUndo();
    this.runWeekBulkAction(
      {
        kind: 'undo',
        targetWeekStart: undo.targetWeekStart,
        desiredEntries: undo.restoreEntries,
        previousEntries: [],
      },
      'Restored the previous plan.',
      false,
    );
  }

  dismissWeekBulkUndo(): void {
    this.clearWeekBulkUndoTimer();
    this.weekBulkUndo = null;
  }

  entriesForDay(date: string): MealPlanEntry[] {
    return this.entries.filter((entry) => entry.date === date);
  }

  entryFor(date: string, slot: MealSlot): MealPlanEntry | undefined {
    return this.entries.find((entry) => entry.date === date && entry.slot === slot);
  }

  isBusy(date: string, slot: MealSlot): boolean {
    return this.busySlots.has(this.slotKey(date, slot));
  }

  get mealPlanMutationPending(): boolean {
    return (
      this.busySlots.size > 0 || this.inventoryRefreshing || this.weekActionPending
    );
  }

  get totalSlotCount(): number {
    return this.days.length * this.mealSlots.length;
  }

  get weekCoveragePercent(): number {
    return this.totalSlotCount === 0
      ? 0
      : Math.round((this.plannedMealCount / this.totalSlotCount) * 100);
  }

  get distinctRecipeCountThisWeek(): number {
    return new Set(this.entries.map((entry) => entry.recipe_id)).size;
  }

  mealTypeLabel(mealType: MealType): string {
    return this.recipeCategories.find((category) => category.type === mealType)
      ?.label ?? 'Recipe';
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

  recipeMacros(recipe: Recipe): ReadonlyArray<{ label: string; grams: number }> {
    return [
      { label: 'C', grams: recipe.carbs_per_serving },
      { label: 'P', grams: recipe.protein_per_serving },
      { label: 'Fats', grams: recipe.fat_per_serving },
      { label: 'Fiber', grams: recipe.fiber_per_serving },
    ];
  }

  formatGrams(value: number): string {
    return Number.isInteger(value) ? `${value}g` : `${value.toFixed(1)}g`;
  }

  selectRecipeCategory(filter: RecipeFilter): void {
    if (this.activeRecipeFilter === filter) {
      return;
    }
    this.activeRecipeFilter = filter;
    if (filter !== 'all') {
      this.defaultRecipeMealType = filter;
    }
  }

  clearRecipeSearch(): void {
    this.recipeSearch = '';
    setTimeout(() => this.recipeSearchInput?.nativeElement.focus());
  }

  toggleRecipeSidebar(): void {
    this.isRecipeSidebarCollapsed = !this.isRecipeSidebarCollapsed;
    this.persistRecipeSidebarPreference();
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
    this.removalDropActive = false;
  }

  endDrag(): void {
    this.activeDrag = null;
    this.activeDropKey = '';
    this.removalDropActive = false;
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

  isDragAffinity(slot: MealSlot): boolean {
    return this.activeDrag?.recipe.meal_type === slot;
  }

  isDragDeemphasized(slot: MealSlot): boolean {
    return Boolean(this.activeDrag && !this.isDragAffinity(slot));
  }

  enterRemovalZone(): void {
    if (this.activeDrag?.kind === 'entry') {
      this.removalDropActive = true;
    }
  }

  leaveRemovalZone(): void {
    this.removalDropActive = false;
  }

  onRemovalDrop(event: CdkDragDrop<any, any, any>): void {
    const payload = event.item.data as DragPayload | undefined;
    this.endDrag();
    if (payload?.kind !== 'entry' || this.mealPlanMutationPending) {
      return;
    }
    this.clearSlot(payload.originDate, payload.originSlot, true);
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
          this.errorMessage = apiErrorMessage(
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

  private captureSlotPickerTrigger(event?: Event): void {
    this.slotPickerTrigger =
      event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  }

  private showUndoRemoval(entry: MealPlanEntry): void {
    this.dismissWeekBulkUndo();
    this.clearUndoRemovalTimer();
    this.undoRemoval = {
      recipeId: entry.recipe_id,
      recipeName: entry.recipe.name,
      date: entry.date,
      slot: entry.slot,
    };
    this.undoRemovalTimer = setTimeout(
      () => this.dismissUndoRemoval(),
      7000,
    );
  }

  private clearUndoRemovalTimer(): void {
    if (this.undoRemovalTimer !== null) {
      clearTimeout(this.undoRemovalTimer);
      this.undoRemovalTimer = null;
    }
  }

  private runWeekBulkAction(
    action: WeekBulkAction,
    successLabel: string,
    offerUndo = true,
  ): void {
    this.weekActionPending = true;
    this.errorMessage = '';
    this.api
      .applyWeek({
        week_start: action.targetWeekStart,
        entries: action.desiredEntries,
      })
      .pipe(finalize(() => (this.weekActionPending = false)))
      .subscribe({
        next: (plan) => {
          if (this.dateKey(this.weekStart) === action.targetWeekStart) {
            this.entries = plan.entries;
          }
          this.reconcileRecipeInventory(
            'The plan was updated, but inventory could not be refreshed. Reload to check the latest servings.',
          );
          if (offerUndo) {
            this.showWeekBulkUndo(action, successLabel);
          }
        },
        error: (error: HttpErrorResponse) => {
          this.errorMessage = apiErrorMessage(
            error,
            'That action could not be completed. Please try again.',
          );
        },
      });
  }

  private showWeekBulkUndo(action: WeekBulkAction, label: string): void {
    this.dismissUndoRemoval();
    this.clearWeekBulkUndoTimer();
    this.weekBulkUndo = {
      label,
      targetWeekStart: action.targetWeekStart,
      restoreEntries: action.previousEntries,
    };
    this.weekBulkUndoTimer = setTimeout(() => this.dismissWeekBulkUndo(), 8000);
  }

  private clearWeekBulkUndoTimer(): void {
    if (this.weekBulkUndoTimer !== null) {
      clearTimeout(this.weekBulkUndoTimer);
      this.weekBulkUndoTimer = null;
    }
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

  clearSlot(date: string, slot: MealSlot, offerUndo = true): void {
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
    if (offerUndo) {
      this.showUndoRemoval(previousEntry);
    }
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
          if (
            this.undoRemoval?.date === date &&
            this.undoRemoval.slot === slot
          ) {
            this.dismissUndoRemoval();
          }
          this.recipes = previousRecipes;
          this.entries = previousEntries;
          this.syncRecipeReferences();
          this.errorMessage = 'The meal could not be removed. Please try again.';
        },
      });
  }

  undoLastRemoval(): void {
    const removal = this.undoRemoval;
    if (!removal || this.mealPlanMutationPending) {
      return;
    }
    if (this.entryFor(removal.date, removal.slot)) {
      this.dismissUndoRemoval();
      this.errorMessage =
        'That slot is no longer empty, so the removed meal was not restored.';
      return;
    }

    const recipe = this.recipeById(removal.recipeId);
    if (!recipe || !this.hasAvailableServings(recipe)) {
      this.dismissUndoRemoval();
      this.errorMessage =
        'That meal can no longer be restored from the current recipe inventory.';
      return;
    }

    this.dismissUndoRemoval();
    this.saveMeal(recipe, removal.date, removal.slot);
  }

  dismissUndoRemoval(): void {
    this.clearUndoRemovalTimer();
    this.undoRemoval = null;
  }

  dismissError(): void {
    this.errorMessage = '';
  }

  private changeWeek(days: number): void {
    this.dismissUndoRemoval();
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

  private parseDateKey(value: string): Date {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(year, month - 1, day);
  }

  private slotKey(date: string, slot: MealSlot): string {
    return `${date}:${slot}`;
  }

  private weekEntriesAsInput(entries: MealPlanEntry[]): MealPlanWeekEntryInput[] {
    return entries.map((entry) => ({
      date: entry.date,
      slot: entry.slot,
      recipe_id: entry.recipe_id,
    }));
  }

  private restoreRecipeSidebarPreference(): void {
    if (typeof window === 'undefined') {
      return;
    }
    try {
      this.isRecipeSidebarCollapsed =
        window.localStorage.getItem(RECIPE_SIDEBAR_COLLAPSED_KEY) === 'true';
    } catch {
      this.isRecipeSidebarCollapsed = false;
    }
  }

  private persistRecipeSidebarPreference(): void {
    if (typeof window === 'undefined') {
      return;
    }
    try {
      window.localStorage.setItem(
        RECIPE_SIDEBAR_COLLAPSED_KEY,
        String(this.isRecipeSidebarCollapsed),
      );
    } catch {
      // Storage may be unavailable in private or restricted browser contexts.
    }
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
    if (
      this.slotPicker &&
      !recipesById.has(this.slotPicker.recipeId)
    ) {
      this.closeSlotPicker();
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

}

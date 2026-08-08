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
import { FormsModule, NgForm } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { finalize } from 'rxjs/operators';

import { MealPlannerApiService } from './core/meal-planner-api.service';
import {
  MEAL_SLOTS,
  MealPlanEntry,
  MealPlanWeekEntryInput,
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
type RecipeFilter = MealType | 'all';
type CalendarView = 'grid' | 'list';
type SlotPickerMode = 'add' | 'move';

const RECIPE_SIDEBAR_COLLAPSED_KEY = 'cooker.recipeSidebarCollapsed.v1';

interface RecipeDraft {
  name: string;
  total_servings: number | null;
  meal_type: MealType;
  emoji: string;
}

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
    ScrollingModule,
  ],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent implements OnInit, OnDestroy {
  private readonly api = inject(MealPlannerApiService);

  @ViewChild('recipeFormRef') private recipeForm?: NgForm;
  @ViewChild('recipeSearchInput')
  private recipeSearchInput?: ElementRef<HTMLInputElement>;
  @ViewChild('manageRecipesButton')
  private manageRecipesButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('managerNewRecipeButton')
  private managerNewRecipeButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('recipeNameInput')
  private recipeNameInput?: ElementRef<HTMLInputElement>;
  @ViewChild('emojiPaletteToggle')
  private emojiPaletteToggle?: ElementRef<HTMLButtonElement>;
  @ViewChild('deleteCancelButton')
  private deleteCancelButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('weekBulkConfirmButton')
  private weekBulkConfirmButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('weekDatePickerInput')
  private weekDatePickerInput?: ElementRef<HTMLInputElement>;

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
  readonly emojiPalette = [
    { emoji: '🧇', label: 'waffle' },
    { emoji: '🥯', label: 'bagel' },
    { emoji: '🍞', label: 'bread' },
    { emoji: '🧀', label: 'cheese' },
    { emoji: '🥑', label: 'avocado' },
    { emoji: '🥦', label: 'broccoli' },
    { emoji: '🌽', label: 'corn' },
    { emoji: '🥔', label: 'potato' },
    { emoji: '🫘', label: 'beans' },
    { emoji: '🥙', label: 'stuffed flatbread' },
    { emoji: '🍔', label: 'burger' },
    { emoji: '🍕', label: 'pizza' },
    { emoji: '🍣', label: 'sushi' },
    { emoji: '🍤', label: 'shrimp' },
    { emoji: '🥟', label: 'dumplings' },
    { emoji: '🥘', label: 'pan meal' },
    { emoji: '🍚', label: 'rice' },
    { emoji: '🍗', label: 'chicken' },
    { emoji: '🥩', label: 'steak' },
    { emoji: '🐟', label: 'fish' },
    { emoji: '🍇', label: 'grapes' },
    { emoji: '🍓', label: 'strawberry' },
    { emoji: '🫐', label: 'blueberries' },
    { emoji: '🍌', label: 'banana' },
    { emoji: '🥜', label: 'nuts' },
    { emoji: '🍪', label: 'cookie' },
    { emoji: '🍰', label: 'cake' },
    { emoji: '🧁', label: 'cupcake' },
    { emoji: '🥤', label: 'smoothie' },
    { emoji: '☕', label: 'hot drink' },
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
  removalDropActive = false;
  activeRecipeFilter: RecipeFilter = 'all';
  recipeSearch = '';
  isRecipeSidebarCollapsed = false;
  calendarView: CalendarView = 'grid';
  slotPicker: SlotPickerState | null = null;
  slotPickerTargetDate = '';
  slotPickerTargetSlot: MealSlot = 'breakfast';
  undoRemoval: UndoRemovalState | null = null;
  weekBulkConfirm: WeekBulkAction | null = null;
  weekBulkUndo: WeekBulkUndoState | null = null;
  weekActionPending = false;
  isWeekDatePickerOpen = false;
  isRecipeManagerOpen = false;
  isRecipeEditorOpen = false;
  isEmojiPaletteOpen = false;
  openRecipeMenuId: number | null = null;
  recipeFormMode: RecipeFormMode = 'create';
  editingRecipeId: number | null = null;
  private defaultRecipeMealType: MealType = 'breakfast';
  recipeDraft: RecipeDraft = this.emptyRecipeDraft();
  recipeSaving = false;
  deletingRecipeId: number | null = null;
  deleteCandidateId: number | null = null;
  emojiChoiceExplicit = false;
  recipeManagementError = '';
  recipeManagementNotice = '';
  private calendarViewWasChosen = false;
  private recipeMenuTrigger: HTMLElement | null = null;
  private deleteReturnFocus: HTMLElement | null = null;
  private slotPickerTrigger: HTMLElement | null = null;
  private undoRemovalTimer: ReturnType<typeof setTimeout> | null = null;
  private weekBulkConfirmTrigger: HTMLElement | null = null;
  private weekDatePickerTrigger: HTMLElement | null = null;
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

  get recipeFormTitle(): string {
    return this.recipeFormMode === 'edit' ? 'Edit recipe' : 'Create a recipe';
  }

  get recipeFormActionLabel(): string {
    if (this.recipeSaving) {
      return this.recipeFormMode === 'edit' ? 'Saving…' : 'Creating…';
    }
    return this.recipeFormMode === 'edit' ? 'Save changes' : 'Create recipe';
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
    if (this.weekBulkConfirm) {
      this.cancelWeekBulkAction();
      return;
    }
    if (this.isWeekDatePickerOpen) {
      this.closeWeekDatePicker();
      return;
    }
    if (this.slotPicker) {
      this.closeSlotPicker();
      return;
    }
    if (this.isRecipeManagerOpen) {
      if (this.isEmojiPaletteOpen) {
        this.closeEmojiPalette();
        return;
      }
      if (this.openRecipeMenuId !== null) {
        this.closeRecipeMenu();
        return;
      }
      if (this.deleteCandidateId !== null) {
        this.cancelRecipeDelete();
        return;
      }
      this.closeRecipeManager();
    }
  }

  @HostListener('document:click', ['$event'])
  closeManagerPopoversOnOutsideClick(event: MouseEvent): void {
    if (!this.isRecipeManagerOpen || !(event.target instanceof Element)) {
      return;
    }
    if (
      this.openRecipeMenuId !== null &&
      !event.target.closest('.managed-recipe-menu')
    ) {
      this.closeRecipeMenu(false);
    }
    if (
      this.isEmojiPaletteOpen &&
      !event.target.closest('.emoji-picker')
    ) {
      this.closeEmojiPalette(false);
    }
  }

  @HostListener('document:click', ['$event'])
  closeWeekDatePickerOnOutsideClick(event: MouseEvent): void {
    if (
      this.isWeekDatePickerOpen &&
      event.target instanceof Element &&
      !event.target.closest('.week-label-row')
    ) {
      this.closeWeekDatePicker(false);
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
    this.resetRecipeEditorState();
    this.recipeManagementError = '';
    this.recipeManagementNotice = '';
    this.isRecipeManagerOpen = true;
    this.refreshRecipesForManager();
  }

  closeRecipeManager(): void {
    this.isRecipeManagerOpen = false;
    this.resetRecipeEditorState();
    setTimeout(() => this.manageRecipesButton?.nativeElement.focus());
  }

  startCreateRecipe(): void {
    this.closeRecipeMenu(false);
    this.closeEmojiPalette(false);
    this.isRecipeEditorOpen = true;
    this.recipeFormMode = 'create';
    this.editingRecipeId = null;
    this.emojiChoiceExplicit = false;
    this.setRecipeDraft(this.emptyRecipeDraft());
    this.deleteCandidateId = null;
    this.deleteReturnFocus = null;
    this.recipeManagementError = '';
    this.recipeManagementNotice = '';
    this.focusRecipeName();
  }

  startEditRecipe(recipe: Recipe): void {
    this.closeRecipeMenu(false);
    this.closeEmojiPalette(false);
    this.isRecipeEditorOpen = true;
    this.recipeFormMode = 'edit';
    this.editingRecipeId = recipe.id;
    this.emojiChoiceExplicit = Boolean(recipe.emoji?.trim());
    this.setRecipeDraft({
      name: recipe.name,
      total_servings: recipe.total_servings,
      meal_type: recipe.meal_type,
      emoji: recipe.emoji ?? '',
    });
    this.deleteCandidateId = null;
    this.deleteReturnFocus = null;
    this.recipeManagementError = '';
    this.recipeManagementNotice = '';
    this.focusRecipeName();
  }

  closeRecipeEditor(restoreFocus = true): void {
    this.resetRecipeEditorState();
    if (restoreFocus) {
      setTimeout(() => this.managerNewRecipeButton?.nativeElement.focus());
    }
  }

  onRecipeNameChange(name: string): void {
    this.recipeDraft.name = name;
    this.applySuggestedEmoji();
  }

  onRecipeMealTypeChange(mealType: MealType): void {
    this.recipeDraft.meal_type = mealType;
    this.applySuggestedEmoji();
  }

  chooseRecipeEmoji(emoji: string): void {
    this.emojiChoiceExplicit = true;
    this.recipeDraft.emoji = emoji;
    this.closeEmojiPalette();
  }

  clearRecipeEmoji(): void {
    this.emojiChoiceExplicit = true;
    this.recipeDraft.emoji = '';
    this.closeEmojiPalette(false);
  }

  toggleEmojiPalette(): void {
    this.isEmojiPaletteOpen = !this.isEmojiPaletteOpen;
  }

  closeEmojiPalette(restoreFocus = true): void {
    if (!this.isEmojiPaletteOpen) {
      return;
    }
    this.isEmojiPaletteOpen = false;
    if (restoreFocus) {
      setTimeout(() => this.emojiPaletteToggle?.nativeElement.focus());
    }
  }

  toggleRecipeMenu(recipeId: number, event: Event): void {
    const trigger = event.currentTarget;
    if (!(trigger instanceof HTMLElement)) {
      return;
    }
    if (this.openRecipeMenuId === recipeId) {
      this.closeRecipeMenu();
      return;
    }
    this.closeEmojiPalette(false);
    this.openRecipeMenuId = recipeId;
    this.recipeMenuTrigger = trigger;
  }

  closeRecipeMenu(restoreFocus = true): void {
    if (this.openRecipeMenuId === null) {
      return;
    }
    const trigger = this.recipeMenuTrigger;
    this.openRecipeMenuId = null;
    this.recipeMenuTrigger = null;
    if (restoreFocus && trigger?.isConnected) {
      setTimeout(() => trigger.focus());
    }
  }

  plannedMealUsageCount(recipe: Recipe): number {
    return Math.max(0, recipe.planned_meal_count ?? 0);
  }

  recipeUsageLabel(recipe: Recipe): string {
    const usageCount = this.plannedMealUsageCount(recipe);
    return `Used in ${usageCount} planned ${usageCount === 1 ? 'meal' : 'meals'}`;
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
          this.defaultRecipeMealType = savedRecipe.meal_type;
          this.closeRecipeEditor();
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
    this.deleteReturnFocus = this.recipeMenuTrigger;
    this.closeRecipeMenu(false);
    this.closeEmojiPalette(false);
    this.deleteCandidateId = recipeId;
    this.recipeManagementError = '';
    this.recipeManagementNotice = '';
    setTimeout(() => this.deleteCancelButton?.nativeElement.focus());
  }

  cancelRecipeDelete(restoreFocus = true): void {
    const trigger = this.deleteReturnFocus;
    this.deleteCandidateId = null;
    this.deleteReturnFocus = null;
    if (restoreFocus && trigger?.isConnected) {
      setTimeout(() => trigger.focus());
    }
  }

  confirmRecipeDelete(recipe: Recipe): void {
    if (
      this.deletingRecipeId !== null ||
      this.plannedMealUsageCount(recipe) > 0
    ) {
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
          if (this.slotPicker?.recipeId === recipe.id) {
            this.closeSlotPicker();
          }
          if (this.undoRemoval?.recipeId === recipe.id) {
            this.dismissUndoRemoval();
          }
          if (this.activeDrag?.recipe.id === recipe.id) {
            this.endDrag();
          }
          const wasBeingEdited = this.editingRecipeId === recipe.id;
          if (wasBeingEdited) {
            this.closeRecipeEditor(false);
          } else {
            this.deleteCandidateId = null;
            this.deleteReturnFocus = null;
          }
          this.recipeManagementNotice = `${recipe.name} was deleted.`;
          setTimeout(() => this.managerNewRecipeButton?.nativeElement.focus());
        },
        error: (error: HttpErrorResponse) => {
          const conflict = error.status === 409;
          this.recipeManagementError = conflict
            ? this.apiErrorMessage(
                error,
                'This recipe is used in a planned meal. Remove it from the plan before deleting the recipe.',
              )
            : this.apiErrorMessage(
                error,
                'We could not delete that recipe. Please try again.',
              );
          if (conflict) {
            this.refreshRecipesForManager();
          }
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
    this.dismissUndoRemoval();
    this.weekStart = this.startOfWeek(new Date());
    this.setDays();
    this.loadWeek();
  }

  toggleWeekDatePicker(event?: Event): void {
    if (this.isWeekDatePickerOpen) {
      this.closeWeekDatePicker();
      return;
    }
    if (this.mealPlanMutationPending) {
      return;
    }
    this.weekDatePickerTrigger =
      event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.isWeekDatePickerOpen = true;
    setTimeout(() => this.weekDatePickerInput?.nativeElement.focus());
  }

  closeWeekDatePicker(restoreFocus = true): void {
    if (!this.isWeekDatePickerOpen) {
      return;
    }
    this.isWeekDatePickerOpen = false;
    const trigger = this.weekDatePickerTrigger;
    this.weekDatePickerTrigger = null;
    if (restoreFocus && trigger?.isConnected) {
      setTimeout(() => trigger.focus());
    }
  }

  onWeekDatePicked(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    if (!value) {
      return;
    }
    this.dismissUndoRemoval();
    this.weekStart = this.startOfWeek(this.parseDateKey(value));
    this.setDays();
    this.loadWeek();
    this.closeWeekDatePicker(false);
  }

  requestCopyLastWeek(event?: Event): void {
    if (this.mealPlanMutationPending) {
      return;
    }
    this.weekBulkConfirmTrigger =
      event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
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
            this.weekBulkConfirmTrigger = null;
            return;
          }
          const desiredEntries: MealPlanWeekEntryInput[] =
            previousWeekPlan.entries.map((entry) => ({
              date: this.dateKey(this.addDays(this.parseDateKey(entry.date), 7)),
              slot: entry.slot,
              recipe_id: entry.recipe_id,
            }));
          const action: WeekBulkAction = {
            kind: 'copy',
            targetWeekStart,
            desiredEntries,
            previousEntries: this.weekEntriesAsInput(this.entries),
          };
          if (this.entries.length > 0) {
            this.weekBulkConfirm = action;
            setTimeout(() => this.weekBulkConfirmButton?.nativeElement.focus());
          } else {
            this.weekBulkConfirmTrigger = null;
            this.runWeekBulkAction(action, "Copied last week's plan.");
          }
        },
        error: (error: HttpErrorResponse) => {
          this.weekBulkConfirmTrigger = null;
          this.errorMessage = this.apiErrorMessage(
            error,
            'We could not load last week to copy. Please try again.',
          );
        },
      });
  }

  requestClearWeek(event?: Event): void {
    if (this.mealPlanMutationPending || this.entries.length === 0) {
      return;
    }
    this.weekBulkConfirmTrigger =
      event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.weekBulkConfirm = {
      kind: 'clear',
      targetWeekStart: this.dateKey(this.weekStart),
      desiredEntries: [],
      previousEntries: this.weekEntriesAsInput(this.entries),
    };
    setTimeout(() => this.weekBulkConfirmButton?.nativeElement.focus());
  }

  confirmWeekBulkAction(): void {
    const action = this.weekBulkConfirm;
    if (!action) {
      return;
    }
    this.weekBulkConfirm = null;
    const trigger = this.weekBulkConfirmTrigger;
    this.weekBulkConfirmTrigger = null;
    if (trigger?.isConnected) {
      setTimeout(() => trigger.focus());
    }
    const label =
      action.kind === 'copy'
        ? "Copied last week's plan."
        : 'Cleared this week\'s plan.';
    this.runWeekBulkAction(action, label);
  }

  cancelWeekBulkAction(): void {
    this.weekBulkConfirm = null;
    const trigger = this.weekBulkConfirmTrigger;
    this.weekBulkConfirmTrigger = null;
    if (trigger?.isConnected) {
      setTimeout(() => trigger.focus());
    }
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
          this.errorMessage = this.apiErrorMessage(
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

  private emptyRecipeDraft(): RecipeDraft {
    return {
      name: '',
      total_servings: 2,
      meal_type: this.defaultRecipeMealType,
      emoji: '',
    };
  }

  private resetRecipeEditorState(): void {
    this.closeEmojiPalette(false);
    this.closeRecipeMenu(false);
    this.isRecipeEditorOpen = false;
    this.recipeFormMode = 'create';
    this.editingRecipeId = null;
    this.emojiChoiceExplicit = false;
    this.deleteCandidateId = null;
    this.deleteReturnFocus = null;
    this.setRecipeDraft(this.emptyRecipeDraft());
  }

  private focusRecipeName(): void {
    setTimeout(() => this.recipeNameInput?.nativeElement.focus());
  }

  private applySuggestedEmoji(): void {
    if (this.emojiChoiceExplicit) {
      return;
    }
    this.recipeDraft.emoji = this.suggestedRecipeEmoji(
      this.recipeDraft.name,
      this.recipeDraft.meal_type,
    );
  }

  private suggestedRecipeEmoji(name: string, mealType: MealType): string {
    const normalizedName = name.trim().toLocaleLowerCase();
    if (!normalizedName) {
      return '';
    }

    const suggestions: ReadonlyArray<{
      terms: readonly string[];
      emoji: string;
    }> = [
      { terms: ['pancake', 'crepe', 'waffle'], emoji: '🥞' },
      { terms: ['egg', 'omelet', 'omelette'], emoji: '🍳' },
      { terms: ['yogurt', 'oat', 'porridge', 'cereal'], emoji: '🥣' },
      { terms: ['croissant', 'toast', 'bread', 'bagel'], emoji: '🥐' },
      { terms: ['salad', 'greens'], emoji: '🥗' },
      { terms: ['sandwich', 'wrap'], emoji: '🥪' },
      { terms: ['noodle', 'ramen'], emoji: '🍜' },
      { terms: ['pasta', 'spaghetti', 'lasagna'], emoji: '🍝' },
      { terms: ['soup', 'stew'], emoji: '🍲' },
      { terms: ['curry'], emoji: '🍛' },
      { terms: ['taco', 'burrito'], emoji: '🌮' },
      { terms: ['pizza'], emoji: '🍕' },
      { terms: ['salmon', 'sushi', 'fish'], emoji: '🍣' },
      { terms: ['smoothie', 'shake', 'juice'], emoji: '🥤' },
      { terms: ['apple', 'fruit'], emoji: '🍎' },
      { terms: ['cookie', 'biscuit', 'dessert'], emoji: '🍪' },
      { terms: ['nut', 'almond', 'peanut'], emoji: '🥜' },
    ];
    const match = suggestions.find(({ terms }) =>
      terms.some((term) => normalizedName.includes(term)),
    );
    if (match) {
      return match.emoji;
    }

    const mealTypeDefaults: Record<MealType, string> = {
      breakfast: '🍳',
      lunch: '🥗',
      dinner: '🍲',
      snack: '🍎',
    };
    return mealTypeDefaults[mealType];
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

  private refreshRecipesForManager(): void {
    this.api.getRecipes().subscribe({
      next: (recipes) => {
        this.recipes = this.sortedRecipes(recipes);
        this.syncRecipeReferences();
      },
      error: () => {
        if (!this.recipeManagementError) {
          this.recipeManagementError =
            'We could not refresh recipe usage. Close the manager and try again before deleting.';
        }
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

  private apiErrorMessage(error: HttpErrorResponse, fallback: string): string {
    const detail = error.error?.detail;
    return typeof detail === 'string' ? detail : fallback;
  }
}

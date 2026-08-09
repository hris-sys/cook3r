import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  ElementRef,
  HostListener,
  ViewChild,
  inject,
} from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { finalize } from 'rxjs/operators';

import { apiErrorMessage } from '../core/api-error.util';
import { MealPlannerApiService } from '../core/meal-planner-api.service';
import {
  MealType,
  RECIPE_CATEGORIES,
  Recipe,
  RecipePayload,
} from '../models/meal-planner.models';

export interface RecipeEditorDialogData {
  mode: 'create' | 'edit';
  recipe: Recipe | null;
  defaultMealType: MealType;
}

interface RecipeDraft {
  name: string;
  total_servings: number | null;
  meal_type: MealType;
  emoji: string;
  carbs_grams: number | null;
  protein_grams: number | null;
  fat_grams: number | null;
  fiber_grams: number | null;
}

const EMOJI_PRESETS = [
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

const EMOJI_PALETTE = [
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

const EMOJI_SUGGESTIONS: ReadonlyArray<{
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

const MEAL_TYPE_EMOJI_DEFAULTS: Record<MealType, string> = {
  breakfast: '🍳',
  lunch: '🥗',
  dinner: '🍲',
  snack: '🍎',
};

@Component({
  selector: 'app-recipe-editor-dialog',
  standalone: true,
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  templateUrl: './recipe-editor-dialog.component.html',
  styleUrl: './recipe-editor-dialog.component.scss',
})
export class RecipeEditorDialogComponent {
  private readonly api = inject(MealPlannerApiService);
  private readonly dialogRef = inject(MatDialogRef<RecipeEditorDialogComponent>);
  readonly data = inject<RecipeEditorDialogData>(MAT_DIALOG_DATA);

  @ViewChild('recipeFormRef') private recipeForm?: NgForm;
  @ViewChild('emojiPaletteToggle')
  private emojiPaletteToggle?: ElementRef<HTMLButtonElement>;

  readonly recipeCategories = RECIPE_CATEGORIES;
  readonly emojiPresets = EMOJI_PRESETS;
  readonly emojiPalette = EMOJI_PALETTE;

  recipeDraft: RecipeDraft = this.initialDraft();
  isEmojiPaletteOpen = false;
  recipeSaving = false;
  errorMessage = '';
  private emojiChoiceExplicit = Boolean(this.data.recipe?.emoji?.trim());

  get title(): string {
    return this.data.mode === 'edit' ? 'Edit recipe' : 'Create a recipe';
  }

  get actionLabel(): string {
    if (this.recipeSaving) {
      return this.data.mode === 'edit' ? 'Saving…' : 'Creating…';
    }
    return this.data.mode === 'edit' ? 'Save changes' : 'Create recipe';
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.isEmojiPaletteOpen) {
      this.closeEmojiPalette();
    }
  }

  onNameChange(name: string): void {
    this.recipeDraft.name = name;
    this.applySuggestedEmoji();
  }

  onMealTypeChange(mealType: MealType): void {
    this.recipeDraft.meal_type = mealType;
    this.applySuggestedEmoji();
  }

  chooseEmoji(emoji: string): void {
    this.emojiChoiceExplicit = true;
    this.recipeDraft.emoji = emoji;
    this.closeEmojiPalette();
  }

  clearEmoji(): void {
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

  cancel(): void {
    this.dialogRef.close();
  }

  save(isFormValid: boolean | null): void {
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

    const clampMacro = (value: number | null): number => {
      if (value === null || Number.isNaN(value) || value < 0) {
        return 0;
      }
      return Math.min(value, 10_000);
    };

    const payload: RecipePayload = {
      name: this.recipeDraft.name.trim(),
      total_servings: totalServings,
      meal_type: this.recipeDraft.meal_type,
      emoji: this.recipeDraft.emoji.trim() || null,
      carbs_grams: clampMacro(this.recipeDraft.carbs_grams),
      protein_grams: clampMacro(this.recipeDraft.protein_grams),
      fat_grams: clampMacro(this.recipeDraft.fat_grams),
      fiber_grams: clampMacro(this.recipeDraft.fiber_grams),
    };
    if (!payload.name) {
      return;
    }

    const isEditing = this.data.mode === 'edit' && this.data.recipe !== null;
    const request = isEditing
      ? this.api.updateRecipe(this.data.recipe!.id, payload)
      : this.api.createRecipe(payload);

    this.recipeSaving = true;
    this.errorMessage = '';
    request.pipe(finalize(() => (this.recipeSaving = false))).subscribe({
      next: (savedRecipe) => this.dialogRef.close(savedRecipe),
      error: (error: HttpErrorResponse) => {
        this.errorMessage = apiErrorMessage(
          error,
          `We could not ${isEditing ? 'update' : 'create'} that recipe. Please try again.`,
        );
      },
    });
  }

  private applySuggestedEmoji(): void {
    if (this.emojiChoiceExplicit) {
      return;
    }
    this.recipeDraft.emoji = this.suggestedEmoji(
      this.recipeDraft.name,
      this.recipeDraft.meal_type,
    );
  }

  private suggestedEmoji(name: string, mealType: MealType): string {
    const normalizedName = name.trim().toLocaleLowerCase();
    if (!normalizedName) {
      return '';
    }
    const match = EMOJI_SUGGESTIONS.find(({ terms }) =>
      terms.some((term) => normalizedName.includes(term)),
    );
    return match ? match.emoji : MEAL_TYPE_EMOJI_DEFAULTS[mealType];
  }

  private initialDraft(): RecipeDraft {
    const recipe = this.data.recipe;
    if (recipe) {
      return {
        name: recipe.name,
        total_servings: recipe.total_servings,
        meal_type: recipe.meal_type,
        emoji: recipe.emoji ?? '',
        carbs_grams: recipe.carbs_grams,
        protein_grams: recipe.protein_grams,
        fat_grams: recipe.fat_grams,
        fiber_grams: recipe.fiber_grams,
      };
    }
    return {
      name: '',
      total_servings: 2,
      meal_type: this.data.defaultMealType,
      emoji: '',
      carbs_grams: 0,
      protein_grams: 0,
      fat_grams: 0,
      fiber_grams: 0,
    };
  }
}

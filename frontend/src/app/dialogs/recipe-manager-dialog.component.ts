import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatMenuModule } from '@angular/material/menu';
import { finalize } from 'rxjs/operators';

import { apiErrorMessage } from '../core/api-error.util';
import { MealPlannerApiService } from '../core/meal-planner-api.service';
import { MealType, RECIPE_CATEGORIES, Recipe } from '../models/meal-planner.models';
import {
  RecipeEditorDialogComponent,
  RecipeEditorDialogData,
} from './recipe-editor-dialog.component';

export interface RecipeManagerDialogData {
  defaultMealType: MealType;
}

@Component({
  selector: 'app-recipe-manager-dialog',
  standalone: true,
  imports: [MatButtonModule, MatDialogModule, MatMenuModule],
  templateUrl: './recipe-manager-dialog.component.html',
  styleUrl: './recipe-manager-dialog.component.scss',
})
export class RecipeManagerDialogComponent {
  private readonly api = inject(MealPlannerApiService);
  private readonly dialog = inject(MatDialog);
  private readonly dialogRef = inject(MatDialogRef<RecipeManagerDialogComponent>);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  readonly data = inject<RecipeManagerDialogData>(MAT_DIALOG_DATA);

  readonly recipeCategories = RECIPE_CATEGORIES;

  recipes: Recipe[] = [];
  loading = true;
  deleteCandidateId: number | null = null;
  deletingRecipeId: number | null = null;
  errorMessage = '';
  notice = '';
  private deleteReturnFocus: HTMLElement | null = null;
  private defaultMealType: MealType;

  constructor() {
    this.defaultMealType = this.data.defaultMealType;
    this.refresh();
  }

  hasAvailableServings(recipe: Recipe): boolean {
    return recipe.total_servings > 0;
  }

  servingsLeftLabel(recipe: Recipe): string {
    if (!this.hasAvailableServings(recipe)) {
      return 'Run out';
    }
    return `${recipe.total_servings} ${recipe.total_servings === 1 ? 'serving' : 'servings'} left`;
  }

  mealTypeLabel(mealType: MealType): string {
    return this.recipeCategories.find((category) => category.type === mealType)
      ?.label ?? 'Recipe';
  }

  plannedMealUsageCount(recipe: Recipe): number {
    return Math.max(0, recipe.planned_meal_count ?? 0);
  }

  recipeUsageLabel(recipe: Recipe): string {
    const usageCount = this.plannedMealUsageCount(recipe);
    return `Used in ${usageCount} planned ${usageCount === 1 ? 'meal' : 'meals'}`;
  }

  recipeEmoji(recipe: Recipe): string {
    const savedEmoji = recipe.emoji?.trim();
    return savedEmoji || '🍽️';
  }

  close(): void {
    this.dialogRef.close();
  }

  openCreate(): void {
    this.openEditor({ mode: 'create', recipe: null, defaultMealType: this.defaultMealType });
  }

  openEdit(recipe: Recipe): void {
    this.openEditor({ mode: 'edit', recipe, defaultMealType: this.defaultMealType });
  }

  private openEditor(data: RecipeEditorDialogData): void {
    const ref = this.dialog.open(RecipeEditorDialogComponent, {
      data,
      panelClass: 'recipe-editor-panel',
      width: 'min(460px, calc(100vw - 48px))',
      maxHeight: 'calc(100vh - 48px)',
      autoFocus: 'first-tabbable',
    });
    ref.afterClosed().subscribe((savedRecipe: Recipe | undefined) => {
      if (!savedRecipe) {
        return;
      }
      this.defaultMealType = savedRecipe.meal_type;
      const exists = this.recipes.some((recipe) => recipe.id === savedRecipe.id);
      this.recipes = this.sortedRecipes(
        exists
          ? this.recipes.map((recipe) => (recipe.id === savedRecipe.id ? savedRecipe : recipe))
          : [...this.recipes, savedRecipe],
      );
      this.notice = exists
        ? `${savedRecipe.name} was updated.`
        : `${savedRecipe.name} was added to your recipes.`;
      this.errorMessage = '';
    });
  }

  requestDelete(recipeId: number): void {
    this.deleteCandidateId = recipeId;
    this.errorMessage = '';
    this.notice = '';
    // Deferred so MatMenu's own focus-restore-to-trigger (from the menu item
    // click that got us here) resolves first — that's the element we want
    // to return focus to once this confirmation closes.
    setTimeout(() => {
      this.deleteReturnFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.host.nativeElement
        .querySelector<HTMLButtonElement>('.delete-confirmation .keep-recipe-button')
        ?.focus();
    });
  }

  cancelDelete(): void {
    this.deleteCandidateId = null;
    const trigger = this.deleteReturnFocus;
    this.deleteReturnFocus = null;
    if (trigger?.isConnected) {
      setTimeout(() => trigger.focus());
    }
  }

  confirmDelete(recipe: Recipe): void {
    if (this.deletingRecipeId !== null || this.plannedMealUsageCount(recipe) > 0) {
      return;
    }
    this.deletingRecipeId = recipe.id;
    this.errorMessage = '';
    this.notice = '';
    this.api
      .deleteRecipe(recipe.id)
      .pipe(finalize(() => (this.deletingRecipeId = null)))
      .subscribe({
        next: () => {
          this.recipes = this.recipes.filter((item) => item.id !== recipe.id);
          this.deleteCandidateId = null;
          this.deleteReturnFocus = null;
          this.notice = `${recipe.name} was deleted.`;
          setTimeout(() =>
            this.host.nativeElement
              .querySelector<HTMLButtonElement>('.new-recipe-button')
              ?.focus(),
          );
        },
        error: (error: HttpErrorResponse) => {
          const conflict = error.status === 409;
          this.errorMessage = conflict
            ? apiErrorMessage(
                error,
                'This recipe is used in a planned meal. Remove it from the plan before deleting the recipe.',
              )
            : apiErrorMessage(error, 'We could not delete that recipe. Please try again.');
          if (conflict) {
            this.refresh();
          }
        },
      });
  }

  private refresh(): void {
    this.loading = true;
    this.api
      .getRecipes()
      .pipe(finalize(() => (this.loading = false)))
      .subscribe({
        next: (recipes) => {
          this.recipes = this.sortedRecipes(recipes);
        },
        error: () => {
          if (!this.errorMessage) {
            this.errorMessage =
              'We could not load your recipes. Close and try again.';
          }
        },
      });
  }

  private sortedRecipes(recipes: Recipe[]): Recipe[] {
    return [...recipes].sort((first, second) => first.name.localeCompare(second.name));
  }
}

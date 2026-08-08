import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

import {
  MealPlanEntry,
  MealPlanMovePayload,
  MealPlanMoveResponse,
  MealPlanResponse,
  MealPlanWeekApplyPayload,
  MealSlot,
  Recipe,
  RecipePayload,
} from '../models/meal-planner.models';

@Injectable({ providedIn: 'root' })
export class MealPlannerApiService {
  private readonly http = inject(HttpClient);

  getRecipes(): Observable<Recipe[]> {
    return this.http.get<Recipe[]>('/api/recipes');
  }

  createRecipe(payload: RecipePayload): Observable<Recipe> {
    return this.http.post<Recipe>('/api/recipes', payload);
  }

  updateRecipe(recipeId: number, payload: RecipePayload): Observable<Recipe> {
    return this.http.put<Recipe>(`/api/recipes/${recipeId}`, payload);
  }

  deleteRecipe(recipeId: number): Observable<void> {
    return this.http.delete<void>(`/api/recipes/${recipeId}`);
  }

  getMealPlan(weekStart: string): Observable<MealPlanResponse> {
    return this.http.get<MealPlanResponse>('/api/meal-plan', {
      params: { week_start: weekStart },
    });
  }

  updateSlot(
    date: string,
    slot: MealSlot,
    recipeId: number | null,
  ): Observable<MealPlanEntry | null> {
    return this.http.put<MealPlanEntry | null>(
      `/api/meal-plan/slots/${date}/${slot}`,
      { recipe_id: recipeId },
    );
  }

  moveMeal(payload: MealPlanMovePayload): Observable<MealPlanMoveResponse> {
    return this.http.post<MealPlanMoveResponse>('/api/meal-plan/move', payload);
  }

  applyWeek(payload: MealPlanWeekApplyPayload): Observable<MealPlanResponse> {
    return this.http.put<MealPlanResponse>('/api/meal-plan/week', payload);
  }
}

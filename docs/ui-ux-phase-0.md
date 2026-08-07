# Cooker UI/UX baseline

## Architecture decisions

- **Framework and component structure:** Angular 20 standalone application. `AppComponent` renders the recipe sidebar, weekly calendar, and recipe-manager overlay; there are no child feature components yet.
- **Drag and drop:** Angular CDK `DragDropModule`. The recipe library and every calendar slot are registered as connected `cdkDropList` targets inside one `cdkDropListGroup`.
- **State and persistence:** selected-week, recipe, drag, and form state live in `AppComponent`. Recipes and meal-plan entries persist through `MealPlannerApiService` to FastAPI, SQLAlchemy, and PostgreSQL.
- **Recipe references:** persisted meal-plan rows reference `recipes.id` through `recipe_id`. API responses expand the related recipe for rendering; the frontend still uses IDs as identity.

## Surface map

- Recipe sidebar: `frontend/src/app/app.component.html` and the recipe/filter state in `app.component.ts`.
- Week grid: `frontend/src/app/app.component.html`, backed by `days`, `mealSlots`, and `entries` in `app.component.ts`.
- Manage-recipes panel: the conditional overlay in `frontend/src/app/app.component.html`, backed by recipe-editor state in `app.component.ts`.
- Persistence boundary: `frontend/src/app/core/meal-planner-api.service.ts` and `backend/app/main.py`.

## Visual baseline

The pre-change `.week-table` measured **961 px** high at a 1440×900 viewport. Each of its seven day rows measured 126 px. Phase 1 therefore must reduce the rendered week table to **384 px or less** to satisfy the required 60% reduction.

- [1440×900 baseline](ui-baseline/before-1440x900.png)
- [1280×800 baseline](ui-baseline/before-1280x800.png)
- [390×844 baseline](ui-baseline/before-390x844.png)

The workspace did not contain Git metadata when this work began. A repository is initialized at this phase boundary so subsequent phases can be recorded independently as required by the implementation brief.

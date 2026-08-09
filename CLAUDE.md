# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A small full-stack weekly meal planner: a scrollable recipe library beside a Monday-to-Sunday planner grid with four meal slots (breakfast/lunch/dinner/snack) per day. Recipes are dragged from the library into the planner. Each recipe has a finite `total_servings` inventory that is consumed/restored as it's scheduled/unscheduled.

```
Browser -> Angular + nginx :4200 --/api/*--> FastAPI :8000 --> PostgreSQL :5432
```

## Commands

### Full stack (Docker Compose)

```bash
cp .env.example .env
docker compose up --build      # app at :4200, API docs at :8000/docs, health at :8000/health
docker compose down             # stop
docker compose down --volumes   # stop and wipe the postgres_data volume
```

### Backend (`backend/`)

```bash
docker compose up -d db         # Postgres only, for host-run backend/frontend dev servers
python3 -m venv .venv && source .venv/bin/activate
pip install -e .
export DATABASE_URL=postgresql+psycopg://meal_planner:meal_planner@localhost:5432/meal_planner
alembic upgrade head
uvicorn app.main:app --reload --port 8000

pytest                          # run all tests (uses SQLite, not Postgres — see below)
pytest tests/test_api.py::test_move_and_swap_do_not_change_inventory   # single test
alembic revision -m "message"   # new migration; edit the generated file under migrations/versions
```

### Frontend (`frontend/`)

```bash
npm install
npm start                       # ng serve on :4200, proxies /api to localhost:8000 (proxy.conf.json)
npm test -- --watch=false       # Karma/Jasmine
npm run build                   # production build; enforces the budgets below
```

## Architecture

### Backend (`backend/app/`)

Everything routes through a single `app/main.py`: one `api_router` (prefix `/api`) holding every endpoint, no per-resource router modules. `create_app()` is a factory (used directly by `app = create_app()` for the real app, and by `tests/conftest.py` with SQLite + `allow_origins=[]` for tests) — follow this pattern rather than importing a module-level `app` when something needs a fresh instance with different settings.

- `models.py` — SQLAlchemy ORM: `Recipe` and `MealPlanEntry`. `MealSlot`/`MealType` are `StrEnum`s that are the same four values (breakfast/lunch/dinner/snack) but model two different concepts (a recipe's intended meal time vs. a planner grid slot) — don't merge them.
- `schemas.py` — Pydantic request/response models, separate from the ORM models. Validators strip/blank-check `name`, `description`, `emoji` on the way in.
- `database.py` — engine/session factory. Dialect matters: SQLite is used for the test fallback and local no-Docker runs (`create_all` runs at startup for it), Postgres is the real target and is schema-managed exclusively through Alembic (`create_all` is skipped for it).
- `seed.py` — inserts a fixed default recipe set only when the `recipes` table is empty, run from the app's lifespan on startup.
- `config.py` — `pydantic-settings` `Settings`, reads `.env` (`DATABASE_URL`, `ALLOWED_ORIGINS`, `APP_NAME`).

**Concurrency-critical pattern**: recipe inventory (`total_servings`) is shared, mutable state touched from several endpoints (slot PUT/DELETE, move/swap). Every code path that reads a recipe before mutating its `total_servings` takes a row lock via `_locked_recipes()` / `.with_for_update()`, and multi-recipe locks always lock in sorted-id order to avoid deadlocks. When touching these endpoints, preserve that locking pattern rather than reading-then-writing without a lock. `/api/meal-plan/move` is the one endpoint that changes an entry's date/slot without touching inventory — moving or swapping two scheduled meals must never consume or restore a serving.

Deleting a recipe is blocked (409) while any `MealPlanEntry` still references it — the API enforces this even though the DB FK is `ON DELETE CASCADE` (that cascade is only a fallback for direct DB access, not the intended app behavior).

Migrations live in `backend/migrations/versions/`, named `YYYYMMDD_NNNN_description.py`.

### Frontend (`frontend/src/app/`)

There is deliberately one component. `app.component.ts`/`.html`/`.scss` (~1500/900/large lines) hold the entire UI — recipe library, manager modal, and the drag-and-drop planner grid — there is no router and no sub-component tree. `core/meal-planner-api.service.ts` is the sole HTTP boundary (thin wrappers over `/api/*`), and `models/meal-planner.models.ts` holds the shared TS types mirroring the backend schemas. When extending the UI, prefer working within this structure rather than introducing new components unless a real reason to split emerges — this shape has been a deliberate choice through recent phases (see `docs/ui-ux-phase-*.md`).

Uses Angular CDK (`@angular/cdk/drag-drop`, `scrolling`, `a11y`) for the planner's drag-and-drop, virtual scroll, and focus trapping. No NgRx/state library — state is plain component fields/signals.

**Component stylesheet budget**: `angular.json` enforces `anyComponentStyle` max 44kB warning / 50kB error, checked on `npm run build`. Since there's a single component, this is effectively the whole app's style budget — be mindful of SCSS growth in `app.component.scss`.

The dev proxy (`proxy.conf.json`) forwards `/api` to `localhost:8000`; production nginx (`frontend/nginx.conf`) does the equivalent same-origin proxying to the `backend` container.

### Docs

`docs/ui-ux-phase-N.md` are written after each UI phase and describe what changed and how it was verified — check the latest one for the current state of in-progress UI work and established conventions before starting new frontend work. `docs/ui-baseline/` and `docs/ui-phase-N/` hold before/after screenshots at three viewport sizes.

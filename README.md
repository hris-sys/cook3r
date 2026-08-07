# Weekly Meal Planner

A small full-stack app for arranging recipes into a weekly meal plan. The dashboard keeps a scrollable recipe library beside a Monday-to-Sunday planner with four meal slots per day. Recipes can be dragged from the library into the planner.

## Architecture

```text
Browser
  |
  v
Angular + nginx :4200  -- /api/* -->  FastAPI :8000  -->  PostgreSQL :5432
```

| Service | Technology | Responsibility |
| --- | --- | --- |
| `frontend` | Angular, nginx | Weekly dashboard and same-origin `/api` proxy |
| `backend` | Python, FastAPI, SQLAlchemy | Recipe and meal-plan API |
| `db` | PostgreSQL 16 | Persistent recipes and scheduled meals |

Docker Compose gives the services a private network. The browser loads the app at `http://localhost:4200`; nginx forwards its relative `/api` requests to the backend container. PostgreSQL data lives in the named `postgres_data` volume.

## Quick start

The only requirement is a current Docker installation with Docker Compose.

```bash
cp .env.example .env
docker compose up --build
```

Then open:

- App: <http://localhost:4200>
- Interactive API docs: <http://localhost:8000/docs>
- Backend health check: <http://localhost:8000/health>

Stop the stack with `docker compose down`. To also remove all local database data, use `docker compose down --volumes`.

The values in `.env.example` are development defaults. Change the database password before using the stack anywhere beyond local development.

## Local development

You can run PostgreSQL in Docker while using the backend and frontend development servers on the host:

```bash
docker compose up -d db
```

### Backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -e .
export DATABASE_URL=postgresql+psycopg://meal_planner:meal_planner@localhost:5432/meal_planner
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

Alembic creates and upgrades the PostgreSQL schema without clearing existing recipes or planned meals. Run backend tests from `backend/` with `pytest`.

### Frontend

In a second terminal:

```bash
cd frontend
npm install
npm start
```

The Angular development server runs at <http://localhost:4200>. Its development proxy sends `/api` calls to the backend at `http://localhost:8000`. Run frontend tests with `npm test -- --watch=false` and create a production build with `npm run build`.

## API overview

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Service health check |
| `GET` | `/api/recipes?meal_type=breakfast` | List recipes, optionally filtered by meal type |
| `POST` | `/api/recipes` | Create a recipe with its meal time, available servings, and optional emoji |
| `PUT` | `/api/recipes/{id}` | Update a recipe |
| `DELETE` | `/api/recipes/{id}` | Delete a recipe and its scheduled uses |
| `GET` | `/api/meal-plan?week_start=YYYY-MM-DD` | Get one week of scheduled meals |
| `PUT` | `/api/meal-plan/slots/{date}/{slot}` | Assign a recipe to one slot |
| `DELETE` | `/api/meal-plan/slots/{date}/{slot}` | Clear one slot |
| `POST` | `/api/meal-plan/move` | Move or swap a scheduled meal without consuming another serving |

See `/docs` for request bodies, responses, and validation details.

## Current capabilities

- Browse recipes in separate Breakfast, Lunch, Dinner, and Snacks sections.
- Create, edit, and delete recipes from the in-app recipe manager.
- Set each recipe's meal time, available servings, and optional emoji.
- View one Monday-to-Sunday week with four meal slots per day.
- Consume one available serving when a recipe is scheduled and restore it when cleared.
- Keep exhausted recipes visible in a disabled Run out group.
- Drag a recipe into a meal slot and persist the assignment.
- Clear an assigned meal slot.
- Navigate between weeks.
- Create, edit, and delete recipes through the REST API.
- Start the complete app and its database with one Compose command.

This is intentionally a bare-bones foundation. Authentication, ingredients, shopping lists, nutrition, and richer meal details are natural follow-up features, but are not part of the first version.

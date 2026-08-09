from contextlib import asynccontextmanager
from datetime import date as DateValue
from datetime import timedelta

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Path, Response, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.config import Settings, get_settings
from app.database import (
    Base,
    create_database_engine,
    create_session_factory,
    get_session,
)
from app.models import MealPlanEntry, MealSlot, MealType, Recipe
from app.schemas import (
    MealPlanEntryRead,
    MealPlanMove,
    MealPlanMoveRead,
    MealPlanSlotUpdate,
    MealPlanWeekApply,
    RecipeCreate,
    RecipeRead,
    RecipeUpdate,
    WeekMealPlanRead,
)
from app.seed import seed_recipes_if_empty


api_router = APIRouter(prefix="/api")
SLOT_ORDER = {slot.value: index for index, slot in enumerate(MealSlot)}


def _locked_recipes(session: Session, *recipe_ids: int) -> dict[int, Recipe]:
    """Lock recipe inventory rows in a stable order to avoid lost updates."""
    unique_ids = sorted(set(recipe_ids))
    if not unique_ids:
        return {}
    recipes = session.scalars(
        select(Recipe)
        .where(Recipe.id.in_(unique_ids))
        .order_by(Recipe.id)
        .with_for_update()
    )
    return {recipe.id: recipe for recipe in recipes}


def _planned_meal_counts(
    session: Session,
    recipe_ids: list[int] | set[int],
) -> dict[int, int]:
    """Return global planned-meal usage counts for the requested recipes."""
    unique_ids = sorted(set(recipe_ids))
    if not unique_ids:
        return {}
    rows = session.execute(
        select(MealPlanEntry.recipe_id, func.count(MealPlanEntry.id))
        .where(MealPlanEntry.recipe_id.in_(unique_ids))
        .group_by(MealPlanEntry.recipe_id)
    )
    counts = {recipe_id: int(count) for recipe_id, count in rows}
    return {recipe_id: counts.get(recipe_id, 0) for recipe_id in unique_ids}


def _per_serving(total: int, basis: int) -> float:
    if basis <= 0:
        return 0.0
    return round(total / basis, 1)


def _recipe_read(recipe: Recipe, planned_meal_count: int) -> RecipeRead:
    basis = recipe.macro_servings_basis
    return RecipeRead(
        id=recipe.id,
        name=recipe.name,
        description=recipe.description,
        meal_type=recipe.meal_type,
        total_servings=recipe.total_servings,
        emoji=recipe.emoji,
        planned_meal_count=planned_meal_count,
        carbs_grams=recipe.carbs_grams,
        protein_grams=recipe.protein_grams,
        fat_grams=recipe.fat_grams,
        fiber_grams=recipe.fiber_grams,
        carbs_per_serving=_per_serving(recipe.carbs_grams, basis),
        protein_per_serving=_per_serving(recipe.protein_grams, basis),
        fat_per_serving=_per_serving(recipe.fat_grams, basis),
        fiber_per_serving=_per_serving(recipe.fiber_grams, basis),
    )


def _meal_plan_entry_schema(
    entry: MealPlanEntry,
    planned_meal_count: int,
) -> MealPlanEntryRead:
    return MealPlanEntryRead(
        id=entry.id,
        date=entry.date,
        slot=entry.slot,
        recipe_id=entry.recipe_id,
        recipe=_recipe_read(entry.recipe, planned_meal_count),
    )


def _meal_plan_entry_read(session: Session, entry_id: int) -> MealPlanEntryRead:
    entry = session.scalar(
        select(MealPlanEntry)
        .options(joinedload(MealPlanEntry.recipe))
        .where(MealPlanEntry.id == entry_id)
    )
    if entry is None:  # Defensive: the caller just committed this row.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This meal-plan slot was updated concurrently.",
        )
    planned_meal_count = _planned_meal_counts(session, [entry.recipe_id])[
        entry.recipe_id
    ]
    return _meal_plan_entry_schema(entry, planned_meal_count)


def _restore_serving(recipe: Recipe) -> None:
    # Recipe inventory is bounded by the public API and database constraint.
    recipe.total_servings = min(recipe.total_servings + 1, 100)


def _out_of_servings() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail="This recipe has no servings remaining.",
    )


@api_router.get("/recipes", response_model=list[RecipeRead])
def list_recipes(
    meal_type: MealType | None = None,
    session: Session = Depends(get_session),
) -> list[RecipeRead]:
    query = select(Recipe).order_by(Recipe.name)
    if meal_type is not None:
        query = query.where(Recipe.meal_type == meal_type.value)
    recipes = list(session.scalars(query))
    planned_meal_counts = _planned_meal_counts(
        session,
        [recipe.id for recipe in recipes],
    )
    return [
        _recipe_read(recipe, planned_meal_counts[recipe.id]) for recipe in recipes
    ]


@api_router.post(
    "/recipes",
    response_model=RecipeRead,
    status_code=status.HTTP_201_CREATED,
)
def create_recipe(
    payload: RecipeCreate,
    session: Session = Depends(get_session),
) -> RecipeRead:
    recipe = Recipe(
        name=payload.name,
        description=payload.description,
        meal_type=payload.meal_type.value,
        total_servings=payload.total_servings,
        emoji=payload.emoji,
        carbs_grams=payload.carbs_grams,
        protein_grams=payload.protein_grams,
        fat_grams=payload.fat_grams,
        fiber_grams=payload.fiber_grams,
        macro_servings_basis=payload.total_servings,
    )
    session.add(recipe)
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A recipe with this name already exists.",
        ) from exc
    session.refresh(recipe)
    planned_meal_count = _planned_meal_counts(session, [recipe.id])[recipe.id]
    return _recipe_read(recipe, planned_meal_count)


@api_router.put("/recipes/{recipe_id}", response_model=RecipeRead)
def update_recipe(
    payload: RecipeUpdate,
    recipe_id: int,
    session: Session = Depends(get_session),
) -> RecipeRead:
    recipe = session.scalar(
        select(Recipe).where(Recipe.id == recipe_id).with_for_update()
    )
    if recipe is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Recipe not found.",
        )

    recipe.name = payload.name
    recipe.total_servings = payload.total_servings
    recipe.meal_type = payload.meal_type.value
    recipe.emoji = payload.emoji
    recipe.carbs_grams = payload.carbs_grams
    recipe.protein_grams = payload.protein_grams
    recipe.fat_grams = payload.fat_grams
    recipe.fiber_grams = payload.fiber_grams
    recipe.macro_servings_basis = payload.total_servings
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A recipe with this name already exists.",
        ) from exc
    session.refresh(recipe)
    planned_meal_count = _planned_meal_counts(session, [recipe.id])[recipe.id]
    return _recipe_read(recipe, planned_meal_count)


@api_router.delete(
    "/recipes/{recipe_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        status.HTTP_409_CONFLICT: {
            "description": "The recipe is still used by planned meals.",
        },
    },
)
def delete_recipe(
    recipe_id: int,
    session: Session = Depends(get_session),
) -> Response:
    recipe = session.scalar(
        select(Recipe).where(Recipe.id == recipe_id).with_for_update()
    )
    if recipe is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Recipe not found.",
        )
    planned_meal_count = _planned_meal_counts(session, [recipe.id])[recipe.id]
    if planned_meal_count > 0:
        session.rollback()
        meal_label = (
            "planned meal" if planned_meal_count == 1 else "planned meals"
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"This recipe is used in {planned_meal_count} {meal_label}. "
                "Remove those meals before deleting the recipe."
            ),
        )
    session.delete(recipe)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def _week_meal_plan_read(session: Session, week_start: DateValue) -> WeekMealPlanRead:
    week_end = week_start + timedelta(days=6)
    entries = list(
        session.scalars(
            select(MealPlanEntry)
            .options(joinedload(MealPlanEntry.recipe))
            .where(MealPlanEntry.date.between(week_start, week_end))
        )
    )
    entries.sort(key=lambda entry: (entry.date, SLOT_ORDER[entry.slot]))
    planned_meal_counts = _planned_meal_counts(
        session,
        {entry.recipe_id for entry in entries},
    )
    return WeekMealPlanRead(
        week_start=week_start,
        week_end=week_end,
        entries=[
            _meal_plan_entry_schema(entry, planned_meal_counts[entry.recipe_id])
            for entry in entries
        ],
    )


@api_router.get("/meal-plan", response_model=WeekMealPlanRead)
def get_meal_plan(
    week_start: DateValue,
    session: Session = Depends(get_session),
) -> WeekMealPlanRead:
    return _week_meal_plan_read(session, week_start)


@api_router.put("/meal-plan/week", response_model=WeekMealPlanRead)
def apply_week_meal_plan(
    payload: MealPlanWeekApply,
    session: Session = Depends(get_session),
) -> WeekMealPlanRead:
    """Bulk-replace a week's occupied slots without touching recipe inventory.

    Backs copy-week, clear-week, and their undos. Any (date, slot) in the
    target week that is absent from ``payload.entries`` is cleared; slots
    that displace an existing manual (inventory-consuming) assignment still
    restore that recipe's serving, but nothing newly placed here consumes
    one — see MealPlanEntry.consumes_serving.
    """
    week_start = payload.week_start
    week_end = week_start + timedelta(days=6)

    existing_entries = list(
        session.scalars(
            select(MealPlanEntry)
            .where(MealPlanEntry.date.between(week_start, week_end))
            .order_by(MealPlanEntry.date, MealPlanEntry.slot)
            .with_for_update()
        )
    )
    existing_by_location = {(entry.date, entry.slot): entry for entry in existing_entries}
    desired_by_location = {
        (entry.date, entry.slot.value): entry.recipe_id for entry in payload.entries
    }

    recipe_ids = {entry.recipe_id for entry in existing_entries} | {
        entry.recipe_id for entry in payload.entries
    }
    recipes = _locked_recipes(session, *recipe_ids)

    missing_recipe_ids = sorted(
        {entry.recipe_id for entry in payload.entries} - recipes.keys()
    )
    if missing_recipe_ids:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Recipe(s) not found: {missing_recipe_ids}",
        )

    for location in set(existing_by_location) | set(desired_by_location):
        entry_date, slot_value = location
        existing = existing_by_location.get(location)
        desired_recipe_id = desired_by_location.get(location)

        if existing is None and desired_recipe_id is None:
            continue

        if desired_recipe_id is None:
            recipe = recipes.get(existing.recipe_id)
            if recipe is not None and existing.consumes_serving:
                _restore_serving(recipe)
            session.delete(existing)
            continue

        if existing is None:
            session.add(
                MealPlanEntry(
                    date=entry_date,
                    slot=slot_value,
                    recipe_id=desired_recipe_id,
                    consumes_serving=False,
                )
            )
            continue

        if existing.recipe_id == desired_recipe_id:
            continue

        recipe = recipes.get(existing.recipe_id)
        if recipe is not None and existing.consumes_serving:
            _restore_serving(recipe)
        existing.recipe_id = desired_recipe_id
        existing.consumes_serving = False

    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This week's meal plan was updated concurrently.",
        ) from exc

    return _week_meal_plan_read(session, week_start)


@api_router.put(
    "/meal-plan/slots/{date}/{slot}",
    response_model=MealPlanEntryRead,
    responses={status.HTTP_204_NO_CONTENT: {"description": "Slot cleared"}},
)
def put_meal_plan_slot(
    payload: MealPlanSlotUpdate,
    date: DateValue = Path(),
    slot: MealSlot = Path(),
    session: Session = Depends(get_session),
) -> MealPlanEntryRead | Response:
    entry = session.scalar(
        select(MealPlanEntry)
        .where(
            MealPlanEntry.date == date,
            MealPlanEntry.slot == slot.value,
        )
        .with_for_update()
    )

    if payload.recipe_id is None:
        if entry is not None:
            recipes = _locked_recipes(session, entry.recipe_id)
            recipe = recipes.get(entry.recipe_id)
            if recipe is not None and entry.consumes_serving:
                _restore_serving(recipe)
            session.delete(entry)
            session.commit()
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    if entry is not None and entry.recipe_id == payload.recipe_id:
        # Re-dropping the same recipe into the same slot is an inventory no-op.
        return _meal_plan_entry_read(session, entry.id)

    recipe_ids = [payload.recipe_id]
    if entry is not None:
        recipe_ids.append(entry.recipe_id)
    recipes = _locked_recipes(session, *recipe_ids)
    recipe = recipes.get(payload.recipe_id)
    if recipe is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Recipe not found.",
        )
    if recipe.total_servings == 0:
        raise _out_of_servings()

    if entry is None:
        entry = MealPlanEntry(
            date=date,
            slot=slot.value,
            recipe_id=recipe.id,
            consumes_serving=True,
        )
        session.add(entry)
    else:
        displaced_recipe = recipes.get(entry.recipe_id)
        if displaced_recipe is not None and entry.consumes_serving:
            _restore_serving(displaced_recipe)
        entry.recipe_id = recipe.id
        entry.consumes_serving = True
    recipe.total_servings -= 1

    try:
        session.flush()
        entry_id = entry.id
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This meal-plan slot was updated concurrently.",
        ) from exc

    return _meal_plan_entry_read(session, entry_id)


@api_router.post(
    "/meal-plan/move",
    response_model=MealPlanMoveRead,
)
def move_meal_plan_entry(
    payload: MealPlanMove,
    session: Session = Depends(get_session),
) -> MealPlanMoveRead:
    """Move or swap scheduled meals without changing recipe inventory."""
    entries = list(
        session.scalars(
            select(MealPlanEntry)
            .where(
                or_(
                    and_(
                        MealPlanEntry.date == payload.origin_date,
                        MealPlanEntry.slot == payload.origin_slot.value,
                    ),
                    and_(
                        MealPlanEntry.date == payload.target_date,
                        MealPlanEntry.slot == payload.target_slot.value,
                    ),
                )
            )
            .order_by(MealPlanEntry.date, MealPlanEntry.slot)
            .with_for_update()
        )
    )
    by_location = {(entry.date, entry.slot): entry for entry in entries}
    origin = by_location.get((payload.origin_date, payload.origin_slot.value))
    target = by_location.get((payload.target_date, payload.target_slot.value))

    if origin is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The origin meal-plan slot is empty.",
        )

    origin_id = origin.id
    if target is None:
        origin.date = payload.target_date
        origin.slot = payload.target_slot.value
        target_id = origin_id
        origin_after_id: int | None = None
    else:
        target_id = target.id
        origin_after_id = origin_id
        origin.recipe_id, target.recipe_id = target.recipe_id, origin.recipe_id
        origin.consumes_serving, target.consumes_serving = (
            target.consumes_serving,
            origin.consumes_serving,
        )

    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A meal-plan slot was updated concurrently.",
        ) from exc

    target_after = _meal_plan_entry_read(session, target_id)
    origin_after = (
        _meal_plan_entry_read(session, origin_after_id)
        if origin_after_id is not None
        else None
    )
    return MealPlanMoveRead(
        target=target_after,
        origin=origin_after,
    )


@api_router.delete(
    "/meal-plan/slots/{date}/{slot}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_meal_plan_slot(
    date: DateValue = Path(),
    slot: MealSlot = Path(),
    session: Session = Depends(get_session),
) -> Response:
    entry = session.scalar(
        select(MealPlanEntry)
        .where(
            MealPlanEntry.date == date,
            MealPlanEntry.slot == slot.value,
        )
        .with_for_update()
    )
    if entry is not None:
        recipes = _locked_recipes(session, entry.recipe_id)
        recipe = recipes.get(entry.recipe_id)
        if recipe is not None and entry.consumes_serving:
            _restore_serving(recipe)
        session.delete(entry)
        session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def create_app(
    settings: Settings | None = None,
    *,
    database_url: str | None = None,
    seed_on_startup: bool = True,
) -> FastAPI:
    runtime_settings = settings or get_settings()
    engine = create_database_engine(database_url or runtime_settings.database_url)
    session_factory = create_session_factory(engine)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        # Docker/PostgreSQL schema changes are managed by Alembic. Keeping
        # create_all for SQLite makes the lightweight local/test fallback work.
        if engine.dialect.name == "sqlite":
            Base.metadata.create_all(bind=engine)
        if seed_on_startup:
            with session_factory() as session:
                seed_recipes_if_empty(session)
        yield
        engine.dispose()

    application = FastAPI(
        title=runtime_settings.app_name,
        version="0.1.0",
        lifespan=lifespan,
    )
    application.state.engine = engine
    application.state.session_factory = session_factory

    application.add_middleware(
        CORSMiddleware,
        allow_origins=runtime_settings.allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    application.include_router(api_router)
    return application


app = create_app()

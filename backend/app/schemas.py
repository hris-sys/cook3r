from datetime import date, timedelta

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models import MealSlot, MealType


class RecipeCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2_000)
    meal_type: MealType
    total_servings: int = Field(ge=0, le=100)
    emoji: str | None = Field(default=None, max_length=32)
    carbs_grams: int = Field(default=0, ge=0, le=10_000)
    protein_grams: int = Field(default=0, ge=0, le=10_000)
    fat_grams: int = Field(default=0, ge=0, le=10_000)
    fiber_grams: int = Field(default=0, ge=0, le=10_000)

    @field_validator("name")
    @classmethod
    def strip_and_validate_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("name must not be blank")
        return value

    @field_validator("description")
    @classmethod
    def strip_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        return value or None

    @field_validator("emoji")
    @classmethod
    def strip_emoji(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        return value or None


class RecipeUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    total_servings: int = Field(ge=0, le=100)
    meal_type: MealType
    emoji: str | None = Field(default=None, max_length=32)
    carbs_grams: int = Field(default=0, ge=0, le=10_000)
    protein_grams: int = Field(default=0, ge=0, le=10_000)
    fat_grams: int = Field(default=0, ge=0, le=10_000)
    fiber_grams: int = Field(default=0, ge=0, le=10_000)

    @field_validator("name")
    @classmethod
    def strip_and_validate_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("name must not be blank")
        return value

    @field_validator("emoji")
    @classmethod
    def strip_emoji(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        return value or None


class RecipeRead(BaseModel):
    id: int
    name: str
    description: str | None
    meal_type: MealType
    total_servings: int
    emoji: str | None
    planned_meal_count: int = Field(ge=0)
    carbs_grams: int
    protein_grams: int
    fat_grams: int
    fiber_grams: int
    carbs_per_serving: float
    protein_per_serving: float
    fat_per_serving: float
    fiber_per_serving: float

    model_config = ConfigDict(from_attributes=True)


class MealPlanSlotUpdate(BaseModel):
    recipe_id: int | None = Field(gt=0)


class MealPlanMove(BaseModel):
    origin_date: date
    origin_slot: MealSlot
    target_date: date
    target_slot: MealSlot

    @model_validator(mode="after")
    def locations_must_differ(self) -> "MealPlanMove":
        if (
            self.origin_date == self.target_date
            and self.origin_slot == self.target_slot
        ):
            raise ValueError("origin and target meal-plan slots must differ")
        return self


class MealPlanEntryRead(BaseModel):
    id: int
    date: date
    slot: MealSlot
    recipe_id: int
    recipe: RecipeRead

    model_config = ConfigDict(from_attributes=True)


class MealPlanMoveRead(BaseModel):
    target: MealPlanEntryRead
    origin: MealPlanEntryRead | None


class WeekMealPlanRead(BaseModel):
    week_start: date
    week_end: date
    entries: list[MealPlanEntryRead]


class MealPlanWeekEntryInput(BaseModel):
    date: date
    slot: MealSlot
    recipe_id: int = Field(gt=0)


class MealPlanWeekApply(BaseModel):
    """Replace an entire week's occupied slots in one bulk, inventory-neutral step.

    Used for copy-week, clear-week, and their undos: any (date, slot) in the
    target week omitted from `entries` is cleared, and applied entries do not
    consume or restore recipe inventory. This differs deliberately from the
    single-slot endpoints, which always adjust inventory.
    """

    week_start: date
    entries: list[MealPlanWeekEntryInput] = Field(default_factory=list)

    @model_validator(mode="after")
    def entries_must_be_in_week_and_unique(self) -> "MealPlanWeekApply":
        week_end = self.week_start + timedelta(days=6)
        seen: set[tuple[date, MealSlot]] = set()
        for entry in self.entries:
            if not (self.week_start <= entry.date <= week_end):
                raise ValueError(
                    f"entry date {entry.date} is outside the week starting "
                    f"{self.week_start}"
                )
            key = (entry.date, entry.slot)
            if key in seen:
                raise ValueError(
                    f"duplicate entry for {entry.date} {entry.slot.value}"
                )
            seen.add(key)
        return self

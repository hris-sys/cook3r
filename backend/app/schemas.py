from datetime import date

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models import MealSlot, MealType


class RecipeCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2_000)
    meal_type: MealType
    total_servings: int = Field(ge=0, le=100)
    emoji: str | None = Field(default=None, max_length=32)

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

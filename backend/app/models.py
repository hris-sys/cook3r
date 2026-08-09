from __future__ import annotations

from datetime import date as DateValue
from enum import StrEnum

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class MealSlot(StrEnum):
    BREAKFAST = "breakfast"
    LUNCH = "lunch"
    DINNER = "dinner"
    SNACK = "snack"


class MealType(StrEnum):
    BREAKFAST = "breakfast"
    LUNCH = "lunch"
    DINNER = "dinner"
    SNACK = "snack"


class Recipe(Base):
    __tablename__ = "recipes"
    __table_args__ = (
        CheckConstraint(
            "meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')",
            name="ck_recipe_meal_type",
        ),
        CheckConstraint(
            "total_servings BETWEEN 0 AND 100",
            name="ck_recipe_total_servings",
        ),
        CheckConstraint(
            "carbs_grams >= 0 AND protein_grams >= 0 AND fat_grams >= 0"
            " AND fiber_grams >= 0",
            name="ck_recipe_macros_non_negative",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    meal_type: Mapped[str] = mapped_column(String(16))
    total_servings: Mapped[int] = mapped_column(Integer)
    emoji: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # Whole-batch macro totals, as entered on the recipe form.
    carbs_grams: Mapped[int] = mapped_column(Integer, default=0)
    protein_grams: Mapped[int] = mapped_column(Integer, default=0)
    fat_grams: Mapped[int] = mapped_column(Integer, default=0)
    fiber_grams: Mapped[int] = mapped_column(Integer, default=0)
    # Servings count the macro totals above are split across, frozen at the
    # moment the recipe was last saved. Deliberately independent of
    # total_servings, which keeps depleting as the recipe gets scheduled —
    # per-serving macros must not drift just because inventory was consumed.
    macro_servings_basis: Mapped[int] = mapped_column(Integer, default=1)

    meal_plan_entries: Mapped[list[MealPlanEntry]] = relationship(
        back_populates="recipe",
        cascade="all, delete-orphan",
    )


class MealPlanEntry(Base):
    __tablename__ = "meal_plan_entries"
    __table_args__ = (
        UniqueConstraint("meal_date", "slot", name="uq_meal_plan_date_slot"),
        CheckConstraint(
            "slot IN ('breakfast', 'lunch', 'dinner', 'snack')",
            name="ck_meal_plan_slot",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    date: Mapped[DateValue] = mapped_column("meal_date", Date, index=True)
    slot: Mapped[str] = mapped_column(String(16))
    recipe_id: Mapped[int] = mapped_column(
        ForeignKey("recipes.id", ondelete="CASCADE"),
        index=True,
    )
    # Manual, single-slot assignments consume/restore recipe inventory.
    # Bulk week operations (copy, clear, and their undos) intentionally do
    # not, so this flag records which behavior applies when the entry is
    # later displaced or cleared.
    consumes_serving: Mapped[bool] = mapped_column(Boolean, default=True)

    recipe: Mapped[Recipe] = relationship(back_populates="meal_plan_entries")

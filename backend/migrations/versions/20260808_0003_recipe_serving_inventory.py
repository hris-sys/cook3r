"""Treat recipe servings as remaining inventory.

Revision ID: 20260808_0003
Revises: 20260807_0002
Create Date: 2026-08-08
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20260808_0003"
down_revision: str | None = "20260807_0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_SERVINGS_CHECK = "total_servings BETWEEN 1 AND 100"
INVENTORY_SERVINGS_CHECK = "total_servings BETWEEN 0 AND 100"
CONSTRAINT_NAME = "ck_recipe_total_servings"


def _check_names(bind: sa.Connection) -> set[str | None]:
    return {
        constraint["name"]
        for constraint in sa.inspect(bind).get_check_constraints("recipes")
    }


def _replace_servings_constraint(check_expression: str) -> None:
    bind = op.get_bind()
    has_constraint = CONSTRAINT_NAME in _check_names(bind)

    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("recipes", recreate="always") as batch_op:
            if has_constraint:
                batch_op.drop_constraint(CONSTRAINT_NAME, type_="check")
            batch_op.create_check_constraint(CONSTRAINT_NAME, check_expression)
        return

    if has_constraint:
        op.drop_constraint(CONSTRAINT_NAME, "recipes", type_="check")
    op.create_check_constraint(
        CONSTRAINT_NAME,
        "recipes",
        check_expression,
    )


def _consume_existing_meal_plan_entries() -> None:
    # Alembic applies this revision once, so every pre-existing scheduled meal
    # consumes exactly one serving without changing any meal-plan rows or IDs.
    op.execute(
        sa.text(
            """
            UPDATE recipes
            SET total_servings = CASE
                WHEN total_servings - (
                    SELECT COUNT(*)
                    FROM meal_plan_entries
                    WHERE meal_plan_entries.recipe_id = recipes.id
                ) < 0 THEN 0
                ELSE total_servings - (
                    SELECT COUNT(*)
                    FROM meal_plan_entries
                    WHERE meal_plan_entries.recipe_id = recipes.id
                )
            END
            """
        )
    )


def _restore_existing_meal_plan_entries() -> None:
    # Restore the inventory represented by current schedules and normalize zero
    # to one before reinstating the former 1..100 constraint.
    op.execute(
        sa.text(
            """
            UPDATE recipes
            SET total_servings = CASE
                WHEN total_servings + (
                    SELECT COUNT(*)
                    FROM meal_plan_entries
                    WHERE meal_plan_entries.recipe_id = recipes.id
                ) > 100 THEN 100
                WHEN total_servings + (
                    SELECT COUNT(*)
                    FROM meal_plan_entries
                    WHERE meal_plan_entries.recipe_id = recipes.id
                ) < 1 THEN 1
                ELSE total_servings + (
                    SELECT COUNT(*)
                    FROM meal_plan_entries
                    WHERE meal_plan_entries.recipe_id = recipes.id
                )
            END
            """
        )
    )


def upgrade() -> None:
    _replace_servings_constraint(INVENTORY_SERVINGS_CHECK)
    _consume_existing_meal_plan_entries()


def downgrade() -> None:
    _restore_existing_meal_plan_entries()
    _replace_servings_constraint(OLD_SERVINGS_CHECK)

"""Add recipe servings and emoji.

Revision ID: 20260807_0002
Revises: 20260807_0001
Create Date: 2026-08-07
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20260807_0002"
down_revision: str | None = "20260807_0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SERVINGS_CHECK = "total_servings BETWEEN 1 AND 100"


def _column_details(bind: sa.Connection) -> dict[str, dict[str, object]]:
    return {
        column["name"]: column
        for column in sa.inspect(bind).get_columns("recipes")
    }


def _check_names(bind: sa.Connection) -> set[str | None]:
    return {
        constraint["name"]
        for constraint in sa.inspect(bind).get_check_constraints("recipes")
    }


def _backfill_recipes() -> None:
    op.execute(
        sa.text(
            """
            UPDATE recipes
            SET total_servings = 4
            WHERE total_servings IS NULL
               OR total_servings < 1
               OR total_servings > 100
            """
        )
    )
    op.execute(
        sa.text(
            """
            UPDATE recipes
            SET emoji = CASE name
                WHEN 'Pancakes' THEN '🥞'
                WHEN 'Greek Yogurt Bowl' THEN '🥣'
                WHEN 'Chicken Salad' THEN '🥗'
                WHEN 'Salmon Rice Bowl' THEN '🍣'
                WHEN 'Pasta Primavera' THEN '🍝'
                WHEN 'Vegetable Curry' THEN '🍛'
                WHEN 'Tacos' THEN '🌮'
                WHEN 'Fruit Smoothie' THEN '🥤'
                ELSE emoji
            END
            WHERE emoji IS NULL
              AND name IN (
                  'Pancakes',
                  'Greek Yogurt Bowl',
                  'Chicken Salad',
                  'Salmon Rice Bowl',
                  'Pasta Primavera',
                  'Vegetable Curry',
                  'Tacos',
                  'Fruit Smoothie'
              )
            """
        )
    )


def upgrade() -> None:
    bind = op.get_bind()
    columns = _column_details(bind)

    if "total_servings" not in columns:
        op.add_column(
            "recipes",
            sa.Column("total_servings", sa.Integer(), nullable=True),
        )
    if "emoji" not in columns:
        op.add_column(
            "recipes",
            sa.Column("emoji", sa.String(length=32), nullable=True),
        )

    _backfill_recipes()

    columns = _column_details(bind)
    needs_not_null = bool(columns["total_servings"]["nullable"])
    needs_check = "ck_recipe_total_servings" not in _check_names(bind)

    if bind.dialect.name == "sqlite":
        if needs_not_null or needs_check:
            with op.batch_alter_table("recipes", recreate="always") as batch_op:
                if needs_not_null:
                    batch_op.alter_column(
                        "total_servings",
                        existing_type=columns["total_servings"]["type"],
                        nullable=False,
                    )
                if needs_check:
                    batch_op.create_check_constraint(
                        "ck_recipe_total_servings",
                        SERVINGS_CHECK,
                    )
        return

    if needs_not_null:
        op.alter_column(
            "recipes",
            "total_servings",
            existing_type=columns["total_servings"]["type"],
            nullable=False,
        )
    if needs_check:
        op.create_check_constraint(
            "ck_recipe_total_servings",
            "recipes",
            SERVINGS_CHECK,
        )


def downgrade() -> None:
    bind = op.get_bind()
    columns = _column_details(bind)
    has_check = "ck_recipe_total_servings" in _check_names(bind)

    if bind.dialect.name == "sqlite":
        if "total_servings" in columns or "emoji" in columns:
            with op.batch_alter_table("recipes", recreate="always") as batch_op:
                if has_check:
                    batch_op.drop_constraint(
                        "ck_recipe_total_servings",
                        type_="check",
                    )
                if "emoji" in columns:
                    batch_op.drop_column("emoji")
                if "total_servings" in columns:
                    batch_op.drop_column("total_servings")
        return

    if has_check:
        op.drop_constraint(
            "ck_recipe_total_servings",
            "recipes",
            type_="check",
        )
    if "emoji" in columns:
        op.drop_column("recipes", "emoji")
    if "total_servings" in columns:
        op.drop_column("recipes", "total_servings")

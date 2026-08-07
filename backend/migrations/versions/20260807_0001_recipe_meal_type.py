"""Create the initial schema and categorize recipes.

Revision ID: 20260807_0001
Revises:
Create Date: 2026-08-07
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20260807_0001"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MEAL_TYPE_CHECK = "meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')"


def _create_recipes_table() -> None:
    op.create_table(
        "recipes",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("meal_type", sa.String(length=16), nullable=False),
        sa.CheckConstraint(MEAL_TYPE_CHECK, name="ck_recipe_meal_type"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_recipes_name", "recipes", ["name"], unique=True)


def _create_meal_plan_entries_table() -> None:
    op.create_table(
        "meal_plan_entries",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("meal_date", sa.Date(), nullable=False),
        sa.Column("slot", sa.String(length=16), nullable=False),
        sa.Column("recipe_id", sa.Integer(), nullable=False),
        sa.CheckConstraint(
            "slot IN ('breakfast', 'lunch', 'dinner', 'snack')",
            name="ck_meal_plan_slot",
        ),
        sa.ForeignKeyConstraint(
            ["recipe_id"],
            ["recipes.id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "meal_date",
            "slot",
            name="uq_meal_plan_date_slot",
        ),
    )
    op.create_index(
        "ix_meal_plan_entries_meal_date",
        "meal_plan_entries",
        ["meal_date"],
        unique=False,
    )
    op.create_index(
        "ix_meal_plan_entries_recipe_id",
        "meal_plan_entries",
        ["recipe_id"],
        unique=False,
    )


def _backfill_recipe_meal_types() -> None:
    op.execute(
        sa.text(
            """
            UPDATE recipes
            SET meal_type = CASE name
                WHEN 'Pancakes' THEN 'breakfast'
                WHEN 'Greek Yogurt Bowl' THEN 'breakfast'
                WHEN 'Chicken Salad' THEN 'lunch'
                WHEN 'Salmon Rice Bowl' THEN 'lunch'
                WHEN 'Pasta Primavera' THEN 'dinner'
                WHEN 'Vegetable Curry' THEN 'dinner'
                WHEN 'Tacos' THEN 'dinner'
                WHEN 'Fruit Smoothie' THEN 'snack'
                ELSE 'dinner'
            END
            WHERE meal_type IS NULL
               OR meal_type NOT IN ('breakfast', 'lunch', 'dinner', 'snack')
            """
        )
    )


def _upgrade_existing_recipes_table(bind: sa.Connection) -> None:
    columns = {
        column["name"]: column
        for column in sa.inspect(bind).get_columns("recipes")
    }
    if "meal_type" not in columns:
        op.add_column(
            "recipes",
            sa.Column("meal_type", sa.String(length=16), nullable=True),
        )

    _backfill_recipe_meal_types()

    columns = {
        column["name"]: column
        for column in sa.inspect(bind).get_columns("recipes")
    }
    check_names = {
        constraint["name"]
        for constraint in sa.inspect(bind).get_check_constraints("recipes")
    }
    needs_not_null = columns["meal_type"]["nullable"]
    needs_check = "ck_recipe_meal_type" not in check_names

    if bind.dialect.name == "sqlite":
        if needs_not_null or needs_check:
            with op.batch_alter_table("recipes", recreate="always") as batch_op:
                if needs_not_null:
                    batch_op.alter_column(
                        "meal_type",
                        existing_type=columns["meal_type"]["type"],
                        nullable=False,
                    )
                if needs_check:
                    batch_op.create_check_constraint(
                        "ck_recipe_meal_type",
                        MEAL_TYPE_CHECK,
                    )
        return

    if needs_not_null:
        op.alter_column(
            "recipes",
            "meal_type",
            existing_type=columns["meal_type"]["type"],
            nullable=False,
        )
    if needs_check:
        op.create_check_constraint(
            "ck_recipe_meal_type",
            "recipes",
            MEAL_TYPE_CHECK,
        )


def upgrade() -> None:
    bind = op.get_bind()
    table_names = set(sa.inspect(bind).get_table_names())

    if "recipes" not in table_names:
        _create_recipes_table()
    else:
        _upgrade_existing_recipes_table(bind)

    if "meal_plan_entries" not in table_names:
        _create_meal_plan_entries_table()


def downgrade() -> None:
    bind = op.get_bind()
    table_names = set(sa.inspect(bind).get_table_names())
    if "recipes" not in table_names:
        return

    column_names = {
        column["name"]
        for column in sa.inspect(bind).get_columns("recipes")
    }
    if "meal_type" not in column_names:
        return

    check_names = {
        constraint["name"]
        for constraint in sa.inspect(bind).get_check_constraints("recipes")
    }
    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("recipes", recreate="always") as batch_op:
            if "ck_recipe_meal_type" in check_names:
                batch_op.drop_constraint(
                    "ck_recipe_meal_type",
                    type_="check",
                )
            batch_op.drop_column("meal_type")
        return

    if "ck_recipe_meal_type" in check_names:
        op.drop_constraint(
            "ck_recipe_meal_type",
            "recipes",
            type_="check",
        )
    op.drop_column("recipes", "meal_type")

"""Add recipe macro totals and their per-serving basis.

Revision ID: 20260808_0005
Revises: 20260808_0004
Create Date: 2026-08-08
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20260808_0005"
down_revision: str | None = "20260808_0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MACRO_COLUMNS = ("carbs_grams", "protein_grams", "fat_grams", "fiber_grams")
CONSTRAINT_NAME = "ck_recipe_macros_non_negative"
CHECK_EXPRESSION = (
    "carbs_grams >= 0 AND protein_grams >= 0 AND fat_grams >= 0"
    " AND fiber_grams >= 0"
)


def _column_names(bind: sa.Connection) -> set[str]:
    return {column["name"] for column in sa.inspect(bind).get_columns("recipes")}


def _check_names(bind: sa.Connection) -> set[str | None]:
    return {
        constraint["name"]
        for constraint in sa.inspect(bind).get_check_constraints("recipes")
    }


def upgrade() -> None:
    bind = op.get_bind()
    existing = _column_names(bind)

    columns_to_add = [
        sa.Column(name, sa.Integer(), nullable=False, server_default="0")
        for name in MACRO_COLUMNS
        if name not in existing
    ]
    if "macro_servings_basis" not in existing:
        columns_to_add.append(
            sa.Column(
                "macro_servings_basis",
                sa.Integer(),
                nullable=False,
                server_default="1",
            )
        )

    if not columns_to_add:
        return

    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("recipes", recreate="always") as batch_op:
            for column in columns_to_add:
                batch_op.add_column(column)
            batch_op.create_check_constraint(CONSTRAINT_NAME, CHECK_EXPRESSION)
        return

    for column in columns_to_add:
        op.add_column("recipes", column)
    op.create_check_constraint(CONSTRAINT_NAME, "recipes", CHECK_EXPRESSION)


def downgrade() -> None:
    bind = op.get_bind()
    existing = _column_names(bind)
    has_check = CONSTRAINT_NAME in _check_names(bind)
    columns_to_drop = [
        name for name in (*MACRO_COLUMNS, "macro_servings_basis") if name in existing
    ]

    if not columns_to_drop and not has_check:
        return

    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("recipes", recreate="always") as batch_op:
            if has_check:
                batch_op.drop_constraint(CONSTRAINT_NAME, type_="check")
            for name in columns_to_drop:
                batch_op.drop_column(name)
        return

    if has_check:
        op.drop_constraint(CONSTRAINT_NAME, "recipes", type_="check")
    for name in columns_to_drop:
        op.drop_column("recipes", name)

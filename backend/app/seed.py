from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import MealType, Recipe


# (name, description, meal_type, total_servings, emoji, carbs_g, protein_g, fat_g, fiber_g)
# Macro totals are whole-batch (across total_servings), matching how the
# recipe form collects them; per-serving values are derived at read time.
DEFAULT_RECIPES = (
    (
        "Pancakes",
        "Fluffy pancakes with fruit and maple syrup.",
        MealType.BREAKFAST,
        4,
        "🥞",
        180,
        32,
        40,
        8,
    ),
    (
        "Greek Yogurt Bowl",
        "Greek yogurt with berries, granola, and honey.",
        MealType.BREAKFAST,
        2,
        "🥣",
        60,
        28,
        10,
        6,
    ),
    (
        "Chicken Salad",
        "Grilled chicken with crisp seasonal vegetables.",
        MealType.LUNCH,
        4,
        "🥗",
        40,
        120,
        48,
        16,
    ),
    (
        "Salmon Rice Bowl",
        "Roasted salmon, rice, greens, and a light dressing.",
        MealType.LUNCH,
        2,
        "🍣",
        90,
        70,
        30,
        6,
    ),
    (
        "Pasta Primavera",
        "Pasta tossed with colorful vegetables.",
        MealType.DINNER,
        4,
        "🍝",
        220,
        36,
        32,
        16,
    ),
    (
        "Vegetable Curry",
        "A warming vegetable and chickpea curry.",
        MealType.DINNER,
        4,
        "🍛",
        160,
        32,
        44,
        24,
    ),
    (
        "Tacos",
        "Soft tacos with your choice of filling and fresh toppings.",
        MealType.DINNER,
        4,
        "🌮",
        140,
        88,
        56,
        20,
    ),
    (
        "Fruit Smoothie",
        "A quick blend of fruit, yogurt, and oats.",
        MealType.SNACK,
        2,
        "🥤",
        70,
        16,
        6,
        8,
    ),
)


def seed_recipes_if_empty(session: Session) -> None:
    recipe_count = session.scalar(select(func.count()).select_from(Recipe))
    if recipe_count:
        return

    session.add_all(
        Recipe(
            name=name,
            description=description,
            meal_type=meal_type.value,
            total_servings=total_servings,
            emoji=emoji,
            carbs_grams=carbs_grams,
            protein_grams=protein_grams,
            fat_grams=fat_grams,
            fiber_grams=fiber_grams,
            macro_servings_basis=total_servings,
        )
        for (
            name,
            description,
            meal_type,
            total_servings,
            emoji,
            carbs_grams,
            protein_grams,
            fat_grams,
            fiber_grams,
        ) in DEFAULT_RECIPES
    )
    session.commit()

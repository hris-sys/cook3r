from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import MealType, Recipe


DEFAULT_RECIPES = (
    (
        "Pancakes",
        "Fluffy pancakes with fruit and maple syrup.",
        MealType.BREAKFAST,
        4,
        "🥞",
    ),
    (
        "Greek Yogurt Bowl",
        "Greek yogurt with berries, granola, and honey.",
        MealType.BREAKFAST,
        2,
        "🥣",
    ),
    (
        "Chicken Salad",
        "Grilled chicken with crisp seasonal vegetables.",
        MealType.LUNCH,
        4,
        "🥗",
    ),
    (
        "Salmon Rice Bowl",
        "Roasted salmon, rice, greens, and a light dressing.",
        MealType.LUNCH,
        2,
        "🍣",
    ),
    (
        "Pasta Primavera",
        "Pasta tossed with colorful vegetables.",
        MealType.DINNER,
        4,
        "🍝",
    ),
    (
        "Vegetable Curry",
        "A warming vegetable and chickpea curry.",
        MealType.DINNER,
        4,
        "🍛",
    ),
    (
        "Tacos",
        "Soft tacos with your choice of filling and fresh toppings.",
        MealType.DINNER,
        4,
        "🌮",
    ),
    (
        "Fruit Smoothie",
        "A quick blend of fruit, yogurt, and oats.",
        MealType.SNACK,
        2,
        "🥤",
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
        )
        for name, description, meal_type, total_servings, emoji in DEFAULT_RECIPES
    )
    session.commit()

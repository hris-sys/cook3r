from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.seed import DEFAULT_RECIPES


def test_health_and_initial_recipes(client: TestClient) -> None:
    assert client.get("/health").json() == {"status": "ok"}

    response = client.get("/api/recipes")

    assert response.status_code == 200
    assert len(response.json()) == len(DEFAULT_RECIPES)


def test_create_duplicate_and_delete_recipe(client: TestClient) -> None:
    created = client.post(
        "/api/recipes",
        json={
            "name": "  Tomato Soup  ",
            "description": "  Warm and simple.  ",
            "meal_type": "lunch",
            "total_servings": 3,
            "emoji": "  🍅  ",
        },
    )

    assert created.status_code == 201
    assert created.json()["name"] == "Tomato Soup"
    assert created.json()["description"] == "Warm and simple."
    assert created.json()["total_servings"] == 3
    assert created.json()["emoji"] == "🍅"

    updated = client.put(
        f"/api/recipes/{created.json()['id']}",
        json={
            "name": "  Roasted Tomato Soup  ",
            "meal_type": "dinner",
            "total_servings": 6,
            "emoji": "🍲",
        },
    )
    assert updated.status_code == 200
    assert updated.json()["name"] == "Roasted Tomato Soup"
    assert updated.json()["meal_type"] == "dinner"
    assert updated.json()["total_servings"] == 6
    assert updated.json()["emoji"] == "🍲"
    assert updated.json()["description"] == "Warm and simple."

    duplicate_update = client.put(
        f"/api/recipes/{created.json()['id']}",
        json={
            "name": "Pancakes",
            "meal_type": "breakfast",
            "total_servings": 4,
        },
    )
    assert duplicate_update.status_code == 409

    duplicate = client.post(
        "/api/recipes",
        json={
            "name": "Roasted Tomato Soup",
            "meal_type": "lunch",
            "total_servings": 4,
        },
    )
    assert duplicate.status_code == 409

    deleted = client.delete(f"/api/recipes/{created.json()['id']}")
    assert deleted.status_code == 204
    assert all(
        recipe["id"] != created.json()["id"]
        for recipe in client.get("/api/recipes").json()
    )


def test_assign_replace_clear_and_list_meal_plan_slot(client: TestClient) -> None:
    recipes = client.get("/api/recipes").json()
    first_recipe, second_recipe = recipes[:2]
    slot_url = "/api/meal-plan/slots/2026-08-05/dinner"

    assigned = client.put(slot_url, json={"recipe_id": first_recipe["id"]})
    assert assigned.status_code == 200
    assert assigned.json()["date"] == "2026-08-05"
    assert assigned.json()["slot"] == "dinner"
    assert assigned.json()["recipe_id"] == first_recipe["id"]
    assert assigned.json()["recipe"]["total_servings"] == (
        first_recipe["total_servings"] - 1
    )

    same_recipe = client.put(slot_url, json={"recipe_id": first_recipe["id"]})
    assert same_recipe.status_code == 200
    assert same_recipe.json()["recipe"]["total_servings"] == (
        first_recipe["total_servings"] - 1
    )

    replaced = client.put(slot_url, json={"recipe_id": second_recipe["id"]})
    assert replaced.status_code == 200
    assert replaced.json()["recipe_id"] == second_recipe["id"]
    inventories = {
        recipe["id"]: recipe["total_servings"]
        for recipe in client.get("/api/recipes").json()
    }
    assert inventories[first_recipe["id"]] == first_recipe["total_servings"]
    assert inventories[second_recipe["id"]] == second_recipe["total_servings"] - 1

    week = client.get("/api/meal-plan", params={"week_start": "2026-08-03"})
    assert week.status_code == 200
    assert week.json()["week_start"] == "2026-08-03"
    assert week.json()["week_end"] == "2026-08-09"
    assert len(week.json()["entries"]) == 1

    other_week = client.get(
        "/api/meal-plan", params={"week_start": "2026-08-10"}
    )
    assert other_week.json()["entries"] == []

    cleared = client.put(slot_url, json={"recipe_id": None})
    assert cleared.status_code == 204
    restored = {
        recipe["id"]: recipe["total_servings"]
        for recipe in client.get("/api/recipes").json()
    }
    assert restored[second_recipe["id"]] == second_recipe["total_servings"]
    assert (
        client.get("/api/meal-plan", params={"week_start": "2026-08-03"})
        .json()["entries"]
        == []
    )


def test_delete_slot_is_idempotent_and_recipe_delete_is_blocked_while_used(
    client: TestClient,
) -> None:
    recipe = client.post(
        "/api/recipes",
        json={
            "name": "Baked Potato",
            "meal_type": "dinner",
            "total_servings": 2,
        },
    ).json()
    slot_url = "/api/meal-plan/slots/2026-08-06/lunch"
    assert client.put(slot_url, json={"recipe_id": recipe["id"]}).status_code == 200

    blocked = client.delete(f"/api/recipes/{recipe['id']}")
    assert blocked.status_code == 409
    assert blocked.json()["detail"] == (
        "This recipe is used in 1 planned meal. "
        "Remove those meals before deleting the recipe."
    )
    plan = client.get("/api/meal-plan", params={"week_start": "2026-08-03"})
    assert len(plan.json()["entries"]) == 1

    assert client.delete(slot_url).status_code == 204
    assert client.delete(slot_url).status_code == 204
    assert client.delete(f"/api/recipes/{recipe['id']}").status_code == 204
    plan = client.get("/api/meal-plan", params={"week_start": "2026-08-03"})
    assert plan.json()["entries"] == []


def test_exhausted_recipe_cannot_be_scheduled(client: TestClient) -> None:
    recipe = client.post(
        "/api/recipes",
        json={
            "name": "Last Bowl",
            "meal_type": "lunch",
            "total_servings": 1,
        },
    ).json()

    first_slot = "/api/meal-plan/slots/2026-08-06/lunch"
    second_slot = "/api/meal-plan/slots/2026-08-07/lunch"
    assert client.put(first_slot, json={"recipe_id": recipe["id"]}).status_code == 200

    exhausted = client.put(second_slot, json={"recipe_id": recipe["id"]})
    assert exhausted.status_code == 409
    assert exhausted.json()["detail"] == "This recipe has no servings remaining."

    assert client.delete(first_slot).status_code == 204
    restored = client.get("/api/recipes").json()
    assert next(item for item in restored if item["id"] == recipe["id"])[
        "total_servings"
    ] == 1


def test_move_and_swap_do_not_change_inventory(client: TestClient) -> None:
    recipes = client.get("/api/recipes").json()[:2]
    origin_url = "/api/meal-plan/slots/2026-08-05/breakfast"
    target_url = "/api/meal-plan/slots/2026-08-06/lunch"
    empty_url = "/api/meal-plan/slots/2026-08-07/dinner"
    assert client.put(origin_url, json={"recipe_id": recipes[0]["id"]}).status_code == 200
    assert client.put(target_url, json={"recipe_id": recipes[1]["id"]}).status_code == 200

    before = {
        recipe["id"]: recipe["total_servings"]
        for recipe in client.get("/api/recipes").json()
    }
    swapped = client.post(
        "/api/meal-plan/move",
        json={
            "origin_date": "2026-08-05",
            "origin_slot": "breakfast",
            "target_date": "2026-08-06",
            "target_slot": "lunch",
        },
    )
    assert swapped.status_code == 200
    assert swapped.json()["target"]["recipe_id"] == recipes[0]["id"]
    assert swapped.json()["origin"]["recipe_id"] == recipes[1]["id"]

    moved = client.post(
        "/api/meal-plan/move",
        json={
            "origin_date": "2026-08-06",
            "origin_slot": "lunch",
            "target_date": "2026-08-07",
            "target_slot": "dinner",
        },
    )
    assert moved.status_code == 200
    assert moved.json()["target"]["recipe_id"] == recipes[0]["id"]
    assert moved.json()["origin"] is None

    after = {
        recipe["id"]: recipe["total_servings"]
        for recipe in client.get("/api/recipes").json()
    }
    assert after == before


def test_validation_and_missing_resources(client: TestClient) -> None:
    assert (
        client.put(
            "/api/meal-plan/slots/2026-08-05/brunch",
            json={"recipe_id": 1},
        ).status_code
        == 422
    )
    assert (
        client.put(
            "/api/meal-plan/slots/2026-08-05/snack",
            json={"recipe_id": 999_999},
        ).status_code
        == 404
    )
    assert client.delete("/api/recipes/999999").status_code == 404
    assert (
        client.put(
            "/api/recipes/999999",
            json={
                "name": "Missing",
                "meal_type": "snack",
                "total_servings": 1,
            },
        ).status_code
        == 404
    )


def test_startup_seeding_only_runs_when_recipe_table_is_empty(tmp_path) -> None:
    database_url = f"sqlite:///{tmp_path / 'persistent.db'}"
    settings = Settings(database_url=database_url, allowed_origins=[])

    with TestClient(create_app(settings=settings)) as first_client:
        created = first_client.post(
            "/api/recipes",
            json={
                "name": "Keep Me",
                "description": "Added by the user.",
                "meal_type": "snack",
                "total_servings": 1,
            },
        )
        assert created.status_code == 201

    with TestClient(create_app(settings=settings)) as second_client:
        recipes = second_client.get("/api/recipes").json()

    assert len(recipes) == len(DEFAULT_RECIPES) + 1
    assert sum(recipe["name"] == "Pancakes" for recipe in recipes) == 1

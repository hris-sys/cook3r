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


def test_recipe_macros_split_per_serving_and_stay_stable_when_scheduled(
    client: TestClient,
) -> None:
    created = client.post(
        "/api/recipes",
        json={
            "name": "Protein Bowl",
            "meal_type": "lunch",
            "total_servings": 4,
            "carbs_grams": 40,
            "protein_grams": 20,
            "fat_grams": 12,
            "fiber_grams": 8,
        },
    )
    assert created.status_code == 201
    body = created.json()
    assert body["carbs_grams"] == 40
    assert body["protein_grams"] == 20
    assert body["carbs_per_serving"] == 10
    assert body["protein_per_serving"] == 5
    assert body["fat_per_serving"] == 3
    assert body["fiber_per_serving"] == 2
    recipe_id = body["id"]

    # Scheduling the recipe (which decrements total_servings) must not change
    # the per-serving macro split — it is frozen from macro_servings_basis.
    scheduled = client.put(
        "/api/meal-plan/slots/2026-08-03/lunch",
        json={"recipe_id": recipe_id},
    )
    assert scheduled.status_code == 200
    after_schedule = next(
        r for r in client.get("/api/recipes").json() if r["id"] == recipe_id
    )
    assert after_schedule["total_servings"] == 3
    assert after_schedule["protein_per_serving"] == 5

    scheduled_again = client.put(
        "/api/meal-plan/slots/2026-08-04/lunch",
        json={"recipe_id": recipe_id},
    )
    assert scheduled_again.status_code == 200
    after_second_schedule = next(
        r for r in client.get("/api/recipes").json() if r["id"] == recipe_id
    )
    assert after_second_schedule["total_servings"] == 2
    assert after_second_schedule["protein_per_serving"] == 5

    # Editing the recipe re-freezes the basis from whatever is submitted now.
    edited = client.put(
        f"/api/recipes/{recipe_id}",
        json={
            "name": "Protein Bowl",
            "meal_type": "lunch",
            "total_servings": 2,
            "carbs_grams": 40,
            "protein_grams": 20,
            "fat_grams": 12,
            "fiber_grams": 8,
        },
    )
    assert edited.status_code == 200
    assert edited.json()["protein_per_serving"] == 10

    client.delete("/api/meal-plan/slots/2026-08-03/lunch")
    client.delete("/api/meal-plan/slots/2026-08-04/lunch")
    client.delete(f"/api/recipes/{recipe_id}")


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


def test_apply_week_bulk_replace_is_inventory_neutral(client: TestClient) -> None:
    recipes = {recipe["name"]: recipe for recipe in client.get("/api/recipes").json()}
    pancakes = recipes["Pancakes"]
    yogurt = recipes["Greek Yogurt Bowl"]
    starting_servings = pancakes["total_servings"]

    manual_url = "/api/meal-plan/slots/2026-08-03/breakfast"
    assert (
        client.put(manual_url, json={"recipe_id": pancakes["id"]}).status_code == 200
    )
    after_manual = client.get("/api/recipes").json()
    assert (
        next(r for r in after_manual if r["id"] == pancakes["id"])["total_servings"]
        == starting_servings - 1
    )

    bulk_response = client.put(
        "/api/meal-plan/week",
        json={
            "week_start": "2026-08-03",
            "entries": [
                {"date": "2026-08-03", "slot": "breakfast", "recipe_id": pancakes["id"]},
                {"date": "2026-08-04", "slot": "breakfast", "recipe_id": pancakes["id"]},
                {"date": "2026-08-05", "slot": "breakfast", "recipe_id": pancakes["id"]},
            ],
        },
    )
    assert bulk_response.status_code == 200
    week = bulk_response.json()
    assert {entry["date"] for entry in week["entries"]} == {
        "2026-08-03",
        "2026-08-04",
        "2026-08-05",
    }

    after_bulk = {
        r["id"]: r for r in client.get("/api/recipes").json()
    }
    assert after_bulk[pancakes["id"]]["total_servings"] == starting_servings - 1
    assert after_bulk[pancakes["id"]]["planned_meal_count"] == 3

    # Reapplying without 2026-08-03 clears the original manual entry (restoring
    # its serving) and drops the bulk entry at 2026-08-04, while swapping the
    # 2026-08-05 slot to a different recipe without touching either recipe's
    # inventory.
    second_bulk = client.put(
        "/api/meal-plan/week",
        json={
            "week_start": "2026-08-03",
            "entries": [
                {"date": "2026-08-05", "slot": "breakfast", "recipe_id": yogurt["id"]},
            ],
        },
    )
    assert second_bulk.status_code == 200
    assert [e["date"] for e in second_bulk.json()["entries"]] == ["2026-08-05"]

    final = {r["id"]: r for r in client.get("/api/recipes").json()}
    assert final[pancakes["id"]]["total_servings"] == starting_servings
    assert final[pancakes["id"]]["planned_meal_count"] == 0
    assert final[yogurt["id"]]["total_servings"] == yogurt["total_servings"]
    assert final[yogurt["id"]]["planned_meal_count"] == 1


def test_apply_week_validation(client: TestClient) -> None:
    recipe = client.get("/api/recipes").json()[0]

    out_of_week = client.put(
        "/api/meal-plan/week",
        json={
            "week_start": "2026-08-03",
            "entries": [
                {"date": "2026-08-11", "slot": "breakfast", "recipe_id": recipe["id"]},
            ],
        },
    )
    assert out_of_week.status_code == 422

    duplicate_slot = client.put(
        "/api/meal-plan/week",
        json={
            "week_start": "2026-08-03",
            "entries": [
                {"date": "2026-08-03", "slot": "breakfast", "recipe_id": recipe["id"]},
                {"date": "2026-08-03", "slot": "breakfast", "recipe_id": recipe["id"]},
            ],
        },
    )
    assert duplicate_slot.status_code == 422

    missing_recipe = client.put(
        "/api/meal-plan/week",
        json={
            "week_start": "2026-08-03",
            "entries": [
                {"date": "2026-08-03", "slot": "breakfast", "recipe_id": 999_999},
            ],
        },
    )
    assert missing_recipe.status_code == 404


def test_manually_reassigning_a_bulk_entry_makes_it_consume_inventory(
    client: TestClient,
) -> None:
    recipes = client.get("/api/recipes").json()
    bulk_recipe, manual_recipe = recipes[0], recipes[1]
    bulk_starting = bulk_recipe["total_servings"]
    manual_starting = manual_recipe["total_servings"]

    client.put(
        "/api/meal-plan/week",
        json={
            "week_start": "2026-08-03",
            "entries": [
                {
                    "date": "2026-08-03",
                    "slot": "breakfast",
                    "recipe_id": bulk_recipe["id"],
                },
            ],
        },
    )
    unchanged = next(
        r for r in client.get("/api/recipes").json() if r["id"] == bulk_recipe["id"]
    )
    assert unchanged["total_servings"] == bulk_starting

    # Manually assigning a different recipe to a bulk-populated slot both
    # restores nothing for the displaced (non-consuming) bulk recipe and
    # consumes a serving for the newly, manually placed one.
    slot_url = "/api/meal-plan/slots/2026-08-03/breakfast"
    assert (
        client.put(slot_url, json={"recipe_id": manual_recipe["id"]}).status_code
        == 200
    )
    after_reassign = {
        r["id"]: r["total_servings"] for r in client.get("/api/recipes").json()
    }
    assert after_reassign[bulk_recipe["id"]] == bulk_starting
    assert after_reassign[manual_recipe["id"]] == manual_starting - 1

    assert client.delete(slot_url).status_code == 204
    after_clear = {
        r["id"]: r["total_servings"] for r in client.get("/api/recipes").json()
    }
    assert after_clear[manual_recipe["id"]] == manual_starting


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

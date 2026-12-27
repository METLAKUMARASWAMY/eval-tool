from app.matching import best_shelter


def test_skips_full_shelters():
    full = {"name": "A", "capacity": 5, "stored": 5, "people": 9, "distance_km": 1}
    free = {"name": "B", "capacity": 50, "stored": 5, "people": 9, "distance_km": 4}
    assert best_shelter([full, free], 10)["name"] == "B"

def score_shelter(shelter, portions):
    """Prefer shelters that need the food most and can take all of it."""
    free_space = shelter["capacity"] - shelter["stored"]
    if free_space < portions:
        return -1
    need = shelter["people"] / max(1, shelter["stored"])
    distance_penalty = shelter["distance_km"] * 0.4
    return round(need * 10 - distance_penalty, 2)


def best_shelter(shelters, portions):
    ranked = []
    for shelter in shelters:
        score = score_shelter(shelter, portions)
        if score >= 0:
            ranked.append((score, shelter["name"], shelter))
    if not ranked:
        return None
    ranked.sort(key=lambda item: (-item[0], item[1]))
    return ranked[0][2]


def split_large_pickup(shelters, portions):
    plan, remaining = [], portions
    while remaining > 0:
        shelter = best_shelter(shelters, 1)
        if shelter is None:
            break
        amount = min(remaining, shelter["capacity"] - shelter["stored"])
        plan.append({"shelter": shelter["name"], "portions": amount})
        shelter["stored"] += amount
        remaining -= amount
    return plan, remaining

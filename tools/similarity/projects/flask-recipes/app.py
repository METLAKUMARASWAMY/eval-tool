import re

import requests
from flask import Blueprint, Flask, jsonify, request

api = Blueprint("api", __name__, url_prefix="/api")
UNITS = {"g": 1, "kg": 1000, "ml": 1, "l": 1000, "tbsp": 15, "tsp": 5}
AMOUNT = re.compile(r"^(\d+(?:\.\d+)?)\s*(kg|g|ml|l|tbsp|tsp)?\s+(.+)$")
recipes = [
    {"name": "Lentil soup", "serves": 4, "needs": ["300 g lentils", "2 carrots", "1 l water"]},
    {"name": "Pancakes", "serves": 2, "needs": ["200 g flour", "3 eggs", "300 ml milk"]},
]


class Ingredient:
    def __init__(self, line):
        match = AMOUNT.match(line.lower())
        if not match:
            raise ValueError(f"cannot read: {line}")
        number, unit, self.name = match.groups()
        self.quantity = float(number) * UNITS.get(unit, 1)

    def scaled(self, factor):
        return {"name": self.name, "quantity": round(self.quantity * factor, 1)}


def coverage(recipe, fridge):
    needed = [Ingredient(line).name for line in recipe["needs"]]
    have = sum(any(word in name for word in fridge) for name in needed)
    return have / len(needed)


@api.get("/suggest")
def suggest():
    fridge = {w.strip().lower() for w in request.args.get("have", "").split(",") if w.strip()}
    scored = [(coverage(r, fridge), r["name"]) for r in recipes]
    return jsonify([
        {"recipe": name, "match": f"{share:.0%}"}
        for share, name in sorted(scored, reverse=True) if share > 0.3
    ])


@api.get("/recipes/<name>/shopping")
def shopping(name):
    recipe = next((r for r in recipes if r["name"].lower() == name.lower()), None)
    if recipe is None:
        return jsonify(message="unknown recipe"), 404
    people = request.args.get("people", recipe["serves"], type=int)
    factor = people / recipe["serves"]
    return jsonify([Ingredient(line).scaled(factor) for line in recipe["needs"]])


@api.get("/nutrition/<food>")
def nutrition(food):
    try:
        reply = requests.get("https://food.example.com/search", params={"q": food}, timeout=4)
        reply.raise_for_status()
    except requests.RequestException:
        return jsonify(message="the food service does not answer"), 502
    best = reply.json()["products"][0]
    return jsonify(kcal=best["nutriments"].get("energy-kcal_100g"), name=best["product_name"])


def create_app():
    app = Flask(__name__)
    app.register_blueprint(api)
    return app

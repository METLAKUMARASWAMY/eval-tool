from flask import Flask, jsonify, request

from app.matching import best_shelter
from app.store import PickupStore

app = Flask(__name__)
store = PickupStore("pickups.db")


@app.post("/pickups")
def create_pickup():
    body = request.get_json(force=True)
    shop_name = str(body.get("shop", "")).strip()
    portions = int(body.get("portions", 0))
    if not shop_name or portions <= 0:
        return jsonify(error="Shop and portions are required"), 400
    pickup_id = store.add(shop_name, portions, body.get("expires_at"))
    return jsonify(id=pickup_id), 201


@app.post("/pickups/<int:pickup_id>/claim")
def claim_pickup(pickup_id):
    volunteer = str(request.get_json(force=True).get("volunteer", "")).strip()
    pickup = store.find(pickup_id)
    if pickup is None:
        return jsonify(error="Unknown pickup"), 404
    if pickup["volunteer"]:
        return jsonify(error="Someone else has claimed this pickup"), 409
    shelter = best_shelter(store.shelters(), pickup["portions"])
    if shelter is None:
        return jsonify(error="No shelter has room today"), 409
    store.claim(pickup_id, volunteer, shelter["id"])
    return jsonify(shelter=shelter["name"], address=shelter["address"])


@app.get("/pickups")
def list_pickups():
    waiting = [row for row in store.all() if not row["volunteer"]]
    waiting.sort(key=lambda row: row["expires_at"] or "9999")
    return jsonify(pickups=waiting, total=len(waiting))

from datetime import datetime
from math import asin, cos, radians, sin, sqrt

from flask import Flask, jsonify, request
from flask_sqlalchemy import SQLAlchemy

app = Flask(__name__)
app.config["SQLALCHEMY_DATABASE_URI"] = "sqlite:///parking.db"
db = SQLAlchemy(app)


class Spot(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    street = db.Column(db.String(120), nullable=False)
    lat = db.Column(db.Float, nullable=False)
    lon = db.Column(db.Float, nullable=False)
    price = db.Column(db.Float, default=0)
    taken_until = db.Column(db.DateTime)

    def is_free(self):
        return self.taken_until is None or self.taken_until < datetime.utcnow()


def kilometres(lat1, lon1, lat2, lon2):
    lat1, lon1, lat2, lon2 = map(radians, (lat1, lon1, lat2, lon2))
    h = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2
    return 6371 * 2 * asin(sqrt(h))


@app.route("/spots/near")
def near():
    try:
        lat, lon = float(request.args["lat"]), float(request.args["lon"])
    except (KeyError, ValueError):
        return jsonify(error="lat and lon must be numbers"), 400
    limit = float(request.args.get("km", 1.5))
    found = []
    for spot in Spot.query.all():
        away = kilometres(lat, lon, spot.lat, spot.lon)
        if spot.is_free() and away <= limit:
            found.append((away + spot.price * 0.3, away, spot))
    found.sort(key=lambda item: item[0])
    return jsonify([
        {"id": s.id, "street": s.street, "km": round(away, 2), "price": s.price}
        for _, away, s in found[:10]
    ])


@app.route("/spots/<int:spot_id>/reserve", methods=["POST"])
def reserve(spot_id):
    spot = Spot.query.get_or_404(spot_id)
    if not spot.is_free():
        return jsonify(error="somebody was faster"), 409
    until = datetime.fromisoformat(request.json["until"])
    if until <= datetime.utcnow():
        return jsonify(error="this time is in the past"), 400
    spot.taken_until = until
    db.session.commit()
    hours = (until - datetime.utcnow()).total_seconds() / 3600
    return jsonify(cost=round(hours * spot.price, 2))


@app.route("/spots", methods=["POST"])
def create():
    spot = Spot(**{key: request.json[key] for key in ("street", "lat", "lon", "price")})
    db.session.add(spot)
    db.session.commit()
    return jsonify(id=spot.id), 201


if __name__ == "__main__":
    with app.app_context():
        db.create_all()
    app.run(port=8000)

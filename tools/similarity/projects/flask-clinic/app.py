import logging
from datetime import datetime, timedelta
from functools import wraps

import jwt
from flask import Flask, current_app, g, jsonify, request
from flask_sqlalchemy import SQLAlchemy

app = Flask(__name__)
app.config.from_prefixed_env()
db = SQLAlchemy(app)
log = logging.getLogger(__name__)


class Doctor(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(80), nullable=False)
    opens = db.Column(db.Integer, default=9)
    closes = db.Column(db.Integer, default=17)


class Visit(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    doctor_id = db.Column(db.ForeignKey("doctor.id"), nullable=False)
    patient = db.Column(db.String(80), nullable=False)
    begins = db.Column(db.DateTime, nullable=False)
    urgent = db.Column(db.Boolean, default=False)


def signed_in(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        header = request.headers.get("Authorization", "")
        try:
            claims = jwt.decode(
                header.removeprefix("Bearer "), current_app.config["JWT_KEY"], ["HS256"]
            )
        except jwt.InvalidTokenError:
            return jsonify({"error": "please sign in"}), 401
        g.patient = claims["sub"]
        return view(*args, **kwargs)

    return wrapper


def free_slots(doctor, day):
    taken = {v.begins for v in Visit.query.filter_by(doctor_id=doctor.id)}
    slot = day.replace(hour=doctor.opens, minute=0)
    while slot.hour < doctor.closes:
        if slot not in taken and slot > datetime.now():
            yield slot
        slot += timedelta(minutes=20)


@app.get("/doctors/<int:doctor_id>/slots")
def slots(doctor_id):
    doctor = db.get_or_404(Doctor, doctor_id)
    day = datetime.strptime(request.args["day"], "%Y-%m-%d")
    return jsonify([slot.strftime("%H:%M") for slot in free_slots(doctor, day)])


@app.post("/doctors/<int:doctor_id>/visits")
@signed_in
def book(doctor_id):
    doctor = db.get_or_404(Doctor, doctor_id)
    wanted = datetime.fromisoformat(request.get_json()["begins"])
    if wanted not in free_slots(doctor, wanted):
        return jsonify({"error": "this time is not free"}), 409
    visit = Visit(doctor_id=doctor.id, patient=g.patient, begins=wanted)
    db.session.add(visit)
    db.session.commit()
    log.info("visit %s booked", visit.id)
    return jsonify({"id": visit.id}), 201


@app.delete("/visits/<int:visit_id>")
@signed_in
def cancel(visit_id):
    visit = Visit.query.filter_by(id=visit_id, patient=g.patient).first_or_404()
    if visit.begins - datetime.now() < timedelta(hours=24):
        return jsonify({"error": "too late to cancel"}), 422
    db.session.delete(visit)
    db.session.commit()
    return "", 204

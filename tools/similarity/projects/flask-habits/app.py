import os
from collections import defaultdict
from datetime import date, timedelta

from flask import Flask, redirect, render_template, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

app = Flask(__name__)
app.secret_key = os.environ["SECRET_KEY"]

users = {}
habits = defaultdict(dict)


def current_streak(days):
    streak, day = 0, date.today()
    if day not in days:
        day -= timedelta(days=1)
    while day in days:
        streak += 1
        day -= timedelta(days=1)
    return streak


def best_streak(days):
    best = run = 0
    before = None
    for day in sorted(days):
        run = run + 1 if before and day - before == timedelta(days=1) else 1
        best = max(best, run)
        before = day
    return best


@app.route("/signup", methods=["GET", "POST"])
def signup():
    if request.method == "POST":
        name = request.form["name"].strip().lower()
        if name in users:
            return render_template("signup.html", error="This name is taken")
        users[name] = generate_password_hash(request.form["password"])
        session["user"] = name
        return redirect(url_for("overview"))
    return render_template("signup.html")


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        name = request.form["name"].strip().lower()
        if check_password_hash(users.get(name, ""), request.form["password"]):
            session["user"] = name
            return redirect(url_for("overview"))
        return render_template("login.html", error="Wrong name or password")
    return render_template("login.html")


@app.route("/")
def overview():
    if "user" not in session:
        return redirect(url_for("login"))
    cards = []
    for title, days in habits[session["user"]].items():
        week = [date.today() - timedelta(days=n) in days for n in range(6, -1, -1)]
        cards.append({
            "title": title, "week": week,
            "now": current_streak(days), "best": best_streak(days),
        })
    cards.sort(key=lambda card: card["now"], reverse=True)
    return render_template("overview.html", cards=cards)


@app.route("/habit", methods=["POST"])
def add_habit():
    title = request.form["title"].strip()
    if title:
        habits[session["user"]].setdefault(title, set())
    return redirect(url_for("overview"))


@app.route("/habit/<title>/done", methods=["POST"])
def mark_done(title):
    habits[session["user"]][title].add(date.today())
    return redirect(url_for("overview"))


if __name__ == "__main__":
    app.run()

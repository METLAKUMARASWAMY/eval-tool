import sqlite3
from datetime import date, timedelta

from flask import Flask, g, jsonify, request

app = Flask(__name__)
DATABASE = "library.db"
LOAN_DAYS = 21
FINE_PER_DAY = 0.25


def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DATABASE)
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(error):
    db = g.pop("db", None)
    if db is not None:
        db.close()


@app.get("/books")
def list_books():
    words = request.args.get("q", "")
    rows = get_db().execute(
        "SELECT * FROM books WHERE title LIKE ? OR author LIKE ? ORDER BY title",
        (f"%{words}%", f"%{words}%"),
    ).fetchall()
    return jsonify([dict(row) for row in rows])


@app.post("/books")
def add_book():
    data = request.get_json()
    if not data.get("title") or not data.get("author"):
        return jsonify({"error": "title and author are required"}), 400
    db = get_db()
    cursor = db.execute(
        "INSERT INTO books (title, author, copies) VALUES (?, ?, ?)",
        (data["title"], data["author"], data.get("copies", 1)),
    )
    db.commit()
    return jsonify({"id": cursor.lastrowid}), 201


@app.post("/books/<int:book_id>/borrow")
def borrow(book_id):
    db = get_db()
    member = request.get_json()["member"]
    book = db.execute("SELECT copies FROM books WHERE id = ?", (book_id,)).fetchone()
    if book is None:
        return jsonify({"error": "no such book"}), 404
    out = db.execute(
        "SELECT COUNT(*) FROM loans WHERE book_id = ? AND returned IS NULL", (book_id,)
    ).fetchone()[0]
    if out >= book["copies"]:
        return jsonify({"error": "every copy is on loan"}), 409
    due = date.today() + timedelta(days=LOAN_DAYS)
    db.execute(
        "INSERT INTO loans (book_id, member, due) VALUES (?, ?, ?)",
        (book_id, member, due.isoformat()),
    )
    db.commit()
    return jsonify({"due": due.isoformat()}), 201


@app.post("/loans/<int:loan_id>/return")
def give_back(loan_id):
    db = get_db()
    loan = db.execute("SELECT * FROM loans WHERE id = ?", (loan_id,)).fetchone()
    if loan is None or loan["returned"]:
        return jsonify({"error": "this loan is not open"}), 404
    late = (date.today() - date.fromisoformat(loan["due"])).days
    fine = max(0, late) * FINE_PER_DAY
    db.execute("UPDATE loans SET returned = ? WHERE id = ?", (date.today().isoformat(), loan_id))
    db.commit()
    return jsonify({"fine": fine})


if __name__ == "__main__":
    app.run(debug=True)

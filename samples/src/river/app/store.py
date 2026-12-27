import sqlite3


class PickupStore:
    def __init__(self, file_name):
        self.file_name = file_name
        with self.connect() as connection:
            connection.execute(
                "CREATE TABLE IF NOT EXISTS pickups (id INTEGER PRIMARY KEY, shop TEXT,"
                " portions INTEGER, expires_at TEXT, volunteer TEXT, shelter_id INTEGER)"
            )
            connection.execute(
                "CREATE TABLE IF NOT EXISTS shelters (id INTEGER PRIMARY KEY, name TEXT, address TEXT,"
                " people INTEGER, capacity INTEGER, stored INTEGER, distance_km REAL)"
            )

    def connect(self):
        connection = sqlite3.connect(self.file_name)
        connection.row_factory = sqlite3.Row
        return connection

    def add(self, shop, portions, expires_at):
        with self.connect() as connection:
            cursor = connection.execute(
                "INSERT INTO pickups (shop, portions, expires_at) VALUES (?, ?, ?)",
                (shop, portions, expires_at),
            )
            return cursor.lastrowid

    def find(self, pickup_id):
        with self.connect() as connection:
            row = connection.execute("SELECT * FROM pickups WHERE id = ?", (pickup_id,)).fetchone()
            return dict(row) if row else None

    def all(self):
        with self.connect() as connection:
            return [dict(row) for row in connection.execute("SELECT * FROM pickups")]

    def shelters(self):
        with self.connect() as connection:
            return [dict(row) for row in connection.execute("SELECT * FROM shelters")]

    def claim(self, pickup_id, volunteer, shelter_id):
        with self.connect() as connection:
            pickup = self.find(pickup_id)
            connection.execute(
                "UPDATE pickups SET volunteer = ?, shelter_id = ? WHERE id = ?",
                (volunteer, shelter_id, pickup_id),
            )
            connection.execute(
                "UPDATE shelters SET stored = stored + ? WHERE id = ?",
                (pickup["portions"], shelter_id),
            )

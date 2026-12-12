import argparse
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
from contextlib import closing
from datetime import datetime
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
TEAM = os.getenv("FLEET_USER", "fleet")
PASSWORD = os.getenv("FLEET_PASSWORD", "fleet-demo")
SAMPLE_DP = 50000
NO_END = 2**62
ASSETS = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
          "/style.css": ("style.css", "text/css")}


class Problem(Exception):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


def connect():
    db = sqlite3.connect(DB, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def initialize():
    Path(DB).parent.mkdir(parents=True, exist_ok=True)
    with closing(connect()) as db, db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS vehicles (
                plate TEXT PRIMARY KEY, model TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS operators (name TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS vehicle_activity (
                id INTEGER PRIMARY KEY, plate TEXT NOT NULL REFERENCES vehicles(plate) ON UPDATE CASCADE,
                action TEXT NOT NULL, operator_name TEXT REFERENCES operators(name), happened_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS vehicle_activity_plate ON vehicle_activity(plate);
            CREATE TABLE IF NOT EXISTS operator_cars (
                operator_name TEXT NOT NULL REFERENCES operators(name),
                make TEXT NOT NULL, model TEXT NOT NULL, plate TEXT NOT NULL, color TEXT NOT NULL,
                PRIMARY KEY (operator_name, plate)
            );
            CREATE UNIQUE INDEX IF NOT EXISTS operator_car_plate
                ON operator_cars (operator_name, replace(replace(plate, ' ', ''), '-', ''));
            CREATE TABLE IF NOT EXISTS owners (
                name TEXT PRIMARY KEY COLLATE NOCASE
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY, expires INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS bookings (
                id INTEGER PRIMARY KEY, plate TEXT NOT NULL REFERENCES vehicles(plate),
                pickup INTEGER NOT NULL, due INTEGER NOT NULL CHECK(due > pickup),
                booked_by TEXT NOT NULL REFERENCES operators(name), booked_at INTEGER NOT NULL,
                released_by TEXT REFERENCES operators(name), released_at INTEGER,
                returned_by TEXT REFERENCES operators(name), returned_at INTEGER
            );
            CREATE TABLE IF NOT EXISTS pauses (
                id INTEGER PRIMARY KEY, plate TEXT NOT NULL REFERENCES vehicles(plate),
                model TEXT NOT NULL, owner TEXT NOT NULL, reason TEXT NOT NULL,
                taken_by TEXT NOT NULL, pickup INTEGER NOT NULL, due INTEGER,
                entered_by TEXT NOT NULL REFERENCES operators(name), entered_at INTEGER NOT NULL,
                returned_by TEXT REFERENCES operators(name), returned_at INTEGER, resumed_at INTEGER
            );
            CREATE TABLE IF NOT EXISTS booking_conflicts (
                pause_id INTEGER NOT NULL REFERENCES pauses(id),
                booking_id INTEGER NOT NULL REFERENCES bookings(id),
                pickup INTEGER NOT NULL, due INTEGER NOT NULL, booked_by TEXT NOT NULL,
                resolved_at INTEGER, PRIMARY KEY (pause_id, booking_id)
            );
            CREATE TABLE IF NOT EXISTS alert_reads (
                pause_id INTEGER NOT NULL REFERENCES pauses(id), device TEXT NOT NULL,
                read_at INTEGER NOT NULL, PRIMARY KEY (pause_id, device)
            );
            CREATE TABLE IF NOT EXISTS booking_resolutions (
                id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id),
                old_plate TEXT NOT NULL, old_pickup INTEGER NOT NULL, old_due INTEGER NOT NULL,
                new_plate TEXT NOT NULL, new_pickup INTEGER NOT NULL, new_due INTEGER NOT NULL,
                changed_by TEXT NOT NULL REFERENCES operators(name), changed_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS bookings_plate ON bookings(plate);
            CREATE INDEX IF NOT EXISTS pauses_plate ON pauses(plate);
        """)
        db.execute("BEGIN IMMEDIATE")
        vehicle_columns = {row["name"] for row in db.execute("PRAGMA table_info(vehicles)")}
        if "owner" not in vehicle_columns:
            db.execute("ALTER TABLE vehicles ADD COLUMN owner TEXT NOT NULL DEFAULT 'Company-owned'")
            db.execute("UPDATE vehicles SET owner = ? WHERE plate = ?",
                       ("Jules Mendoza", "XYZ 2468"))
        for column, kind in (("make", "TEXT"), ("year", "INTEGER"), ("gps_url", "TEXT"), ("color", "TEXT"),
                             ("removed_at", "INTEGER"), ("removed_by", "TEXT REFERENCES operators(name)")):
            if column not in vehicle_columns:
                db.execute(f"ALTER TABLE vehicles ADD COLUMN {column} {kind}")
        if "make" not in vehicle_columns:
            for make, model, year in (("Toyota", "Vios", 2022), ("Mitsubishi", "Xpander", 2023)):
                db.execute("UPDATE vehicles SET make = ?, model = ?, year = ? WHERE model = ?",
                           (make, model, year, f"{make} {model}"))
        operator_columns = {row["name"] for row in db.execute("PRAGMA table_info(operators)")}
        if "active" not in operator_columns:
            db.execute("ALTER TABLE operators ADD COLUMN active INTEGER NOT NULL DEFAULT 1")
        for column in ("car_make", "car_model", "car_plate", "car_color"):
            if column not in operator_columns:
                db.execute(f"ALTER TABLE operators ADD COLUMN {column} TEXT")
        db.execute("""
            INSERT OR IGNORE INTO operator_cars (operator_name, make, model, plate, color)
            SELECT name, car_make, car_model, car_plate, car_color FROM operators
            WHERE car_make IS NOT NULL AND car_model IS NOT NULL
              AND car_plate IS NOT NULL AND car_color IS NOT NULL
        """)
        booking_columns = {row["name"] for row in db.execute("PRAGMA table_info(bookings)")}
        if "cancelled_by" not in {row["name"] for row in db.execute("PRAGMA table_info(pauses)")}:
            db.execute("ALTER TABLE pauses ADD COLUMN cancelled_by TEXT REFERENCES operators(name)")
        for column, kind in (("rental_total", "INTEGER"), ("dp_required", "INTEGER"),
                             ("dp_received", "INTEGER"), ("owner_at_booking", "TEXT"),
                             ("cancelled_at", "INTEGER"), ("cancelled_by", "TEXT REFERENCES operators(name)"),
                             ("cancellation_fee_paid", "INTEGER")):
            if column not in booking_columns:
                db.execute(f"ALTER TABLE bookings ADD COLUMN {column} {kind}")
        if "owner_at_booking" not in booking_columns:
            db.execute("""
                UPDATE bookings SET owner_at_booking =
                (SELECT owner FROM vehicles WHERE vehicles.plate = bookings.plate)
            """)
        is_new = not db.execute("SELECT 1 FROM vehicles LIMIT 1").fetchone()
        if is_new:
            db.executemany("INSERT INTO vehicles (plate, make, model, year, owner) VALUES (?, ?, ?, ?, ?)", [
                ("ABC 1234", "Toyota", "Vios", 2022, "Company-owned"),
                ("ABC 5678", "Toyota", "Vios", 2022, "Company-owned"),
                ("XYZ 2468", "Mitsubishi", "Xpander", 2023, "Jules Mendoza"),
            ])
            db.executemany("INSERT OR IGNORE INTO operators (name) VALUES (?)",
                           [(name,) for name in ("Ana Reyes", "Marco Cruz", "Sam Santos")])
        db.execute("""
            INSERT OR IGNORE INTO owners (name)
            SELECT DISTINCT owner FROM vehicles WHERE owner != 'Company-owned'
        """)
        if "color" not in vehicle_columns:
            import_operator_cars(db)
        db.execute("""
            INSERT INTO vehicle_activity (plate, action, operator_name, happened_at)
            SELECT v.plate, 'Removed', v.removed_by, v.removed_at FROM vehicles v
            WHERE v.removed_at IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM vehicle_activity a WHERE a.plate = v.plate
                AND a.action = 'Removed' AND a.happened_at = v.removed_at
            )
        """)
        if is_new:
            pickup = int(time.time()) - 86400
            db.execute("""
                INSERT INTO bookings (plate, pickup, due, booked_by, booked_at,
                                      released_by, released_at, returned_by, returned_at,
                                      rental_total, dp_required, dp_received, owner_at_booking)
                VALUES ('XYZ 2468', ?, ?, 'Ana Reyes', ?, 'Marco Cruz', ?, 'Sam Santos', ?,
                        150000, 50000, 50000, 'Jules Mendoza')
            """, (pickup, pickup + 7200, pickup - 3600, pickup, pickup + 6300))


def timestamp(value):
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.utcoffset() is None:
            raise ValueError
        return int(parsed.timestamp())
    except (AttributeError, ValueError, OverflowError, OSError):
        raise Problem(400, "Provide valid pickup and return dates with time zones.")


def period(data):
    start, end = timestamp(data.get("pickup")), timestamp(data.get("due"))
    if start >= end:
        raise Problem(400, "Planned return must be after planned pickup.")
    return start, end


def operator(db, data, field, label):
    name = data.get(field)
    if not isinstance(name, str) or not db.execute(
        "SELECT name FROM operators WHERE name = ? AND active = 1", (name,)
    ).fetchone():
        raise Problem(400, f"Select {label} from the operator list.")
    return name


def field_text(data, field, label, limit=80, optional=False):
    raw = data.get(field, "")
    value = " ".join(raw.split()) if isinstance(raw, str) else ""
    if not isinstance(raw, str) or len(value) > limit or (not optional and not value):
        raise Problem(400, f"Enter a valid {label} (up to {limit} characters).")
    return value


def person_key(name):
    return " ".join(name.split()).casefold()


def operator_name_exists(db, name):
    return any(person_key(row["name"]) == person_key(name)
               for row in db.execute("SELECT name FROM operators"))


def plate_key(plate):
    return re.sub(r"[ -]", "", plate.upper())


def plate_number(data, field):
    plate = field_text(data, field, "plate number", 24).upper()
    if not re.fullmatch(r"[A-Z0-9]+(?:[ -][A-Z0-9]+)*", plate):
        raise Problem(400, "Use letters and numbers, with spaces or hyphens between groups.")
    return plate


def operator_car_details(data):
    return (field_text(data, "car_make", "car make"),
            field_text(data, "car_model", "car model"),
            plate_number(data, "car_plate"),
            field_text(data, "car_color", "car color"))


def import_operator_cars(db):
    existing = {plate_key(row["plate"]): row for row in db.execute("SELECT * FROM vehicles")}
    legacy = {}
    for row in db.execute("SELECT * FROM operator_cars"):
        legacy.setdefault(plate_key(row["plate"]), []).append(row)
    for key, claims in legacy.items():
        fleet = existing.get(key)
        if fleet:
            same_owner = next((row for row in claims
                               if person_key(row["operator_name"]) == person_key(fleet["owner"])), None)
            if same_owner and not fleet["color"]:
                db.execute("UPDATE vehicles SET color = ? WHERE plate = ?", (same_owner["color"], fleet["plate"]))
        elif len(claims) == 1:
            car = claims[0]
            owner = car["operator_name"]
            if person_key(owner) == "company-owned":
                continue
            db.execute("INSERT OR IGNORE INTO owners (name) VALUES (?)", (owner,))
            db.execute("""
                INSERT INTO vehicles (plate, make, model, owner, color)
                VALUES (?, ?, ?, ?, ?)
            """, (car["plate"], car["make"], car["model"], owner, car["color"]))


def add_operator_car(db, name, details, added_by, now):
    if person_key(name) == "company-owned":
        raise Problem(400, "Use a person's name for the operator.")
    make, model, plate, color = details
    db.execute("INSERT OR IGNORE INTO owners (name) VALUES (?)", (name,))
    return save_vehicle(db, dict(make=make, model=model, plate=plate, color=color,
                                 owner=name, added_by=added_by), now)


def save_vehicle(db, data, now):
    plate = plate_number(data, "plate")
    original = field_text(data, "original_plate", "original plate", 24, optional=True)
    key = plate_key(plate)
    for row in db.execute("SELECT plate FROM vehicles"):
        if row["plate"] != original and plate_key(row["plate"]) == key:
            raise Problem(409, "A vehicle already uses that plate.")
    make = field_text(data, "make", "make")
    model = field_text(data, "model", "model")
    year = field_text(data, "year", "year", 4, optional=True)
    if year and (not year.isascii() or not year.isdecimal() or not 1886 <= int(year) <= datetime.now().year + 1):
        raise Problem(400, "Enter a valid model year.")
    color = field_text(data, "color", "car color", optional=True) if "color" in data else None
    owner = field_text(data, "owner", "vehicle owner")
    if owner != "Company-owned":
        match = db.execute("SELECT name FROM owners WHERE name = ?", (owner,)).fetchone()
        if not match:
            raise Problem(400, "Select an owner from the list.")
        owner = match["name"]
    gps_url = field_text(data, "gps_url", "GPS link", 2048, optional=True)
    if gps_url:
        try:
            url = urlsplit(gps_url)
            if url.scheme not in ("https", "http") or not url.hostname or any(c.isspace() for c in gps_url):
                raise ValueError
        except ValueError:
            raise Problem(400, "Enter an HTTP or HTTPS GPS link.")
    values = (plate, make, model, int(year) if year else None, owner, gps_url, color)
    if not original:
        added_by = operator(db, data, "added_by", "Added by")
        db.execute("""
            INSERT INTO vehicles (plate, make, model, year, owner, gps_url, color) VALUES (?, ?, ?, ?, ?, ?, ?)
        """, values)
        record_vehicle_activity(db, plate, "Added", added_by, now)
        return 201
    db.execute("PRAGMA defer_foreign_keys = ON")
    changed = db.execute("""
        UPDATE vehicles SET plate = ?, make = ?, model = ?, year = ?, owner = ?, gps_url = ?,
            color = COALESCE(?, color)
        WHERE plate = ? AND removed_at IS NULL
    """, (*values, original))
    if not changed.rowcount:
        raise Problem(404, "Vehicle not found.")
    if original != plate:
        db.execute("UPDATE bookings SET plate = ? WHERE plate = ?", (plate, original))
        db.execute("UPDATE pauses SET plate = ? WHERE plate = ?", (plate, original))
    return 200


def record_vehicle_activity(db, plate, action, name, now):
    db.execute("INSERT INTO vehicle_activity (plate, action, operator_name, happened_at) VALUES (?, ?, ?, ?)",
               (plate, action, name, now))


def set_vehicle_removed(db, data, now, removing):
    plate = field_text(data, "plate", "plate number", 24)
    vehicle = db.execute("SELECT removed_at FROM vehicles WHERE plate = ?", (plate,)).fetchone()
    if not vehicle:
        raise Problem(404, "Vehicle not found.")
    if removing == (vehicle["removed_at"] is not None):
        raise Problem(409, "This car is already removed." if removing else "This car is already active.")
    if removing:
        name = operator(db, data, "removed_by", "Removed by")
        if db.execute("""
            SELECT 1 FROM bookings WHERE plate = :plate AND returned_at IS NULL AND cancelled_at IS NULL
            AND (released_at IS NOT NULL OR due > :now)
        """, {"plate": plate, "now": now}).fetchone():
            raise Problem(409, "Cancel upcoming or current reservations and record any outstanding return before removing this car.")
        if db.execute("SELECT 1 FROM pauses WHERE plate = ? AND resumed_at IS NULL", (plate,)).fetchone():
            raise Problem(409, "Close the rental pause before removing this car.")
        db.execute("UPDATE vehicles SET removed_at = ?, removed_by = ? WHERE plate = ?", (now, name, plate))
    else:
        name = operator(db, data, "restored_by", "Restored by")
        db.execute("UPDATE vehicles SET removed_at = NULL, removed_by = NULL WHERE plate = ?", (plate,))
    record_vehicle_activity(db, plate, "Removed" if removing else "Restored", name, now)


def conflict(db, plate, start, end, now, exclude=0):
    return db.execute("""
        SELECT id, due, released_at IS NOT NULL AND due <= :now AS overdue
        FROM bookings
        WHERE plate = :plate AND id != :exclude AND returned_at IS NULL AND cancelled_at IS NULL
          AND COALESCE(released_at, pickup) < :end
          AND (due > :start OR (released_at IS NOT NULL AND due <= :now))
        ORDER BY overdue DESC, due DESC LIMIT 1
    """, dict(plate=plate, start=start, end=end, now=now, exclude=exclude)).fetchone()


def pause_conflict(db, plate, start, end, now):
    return db.execute("""
        SELECT id, due, due IS NULL OR due <= :now AS open_ended
        FROM pauses WHERE plate = :plate AND resumed_at IS NULL
        AND pickup < :end AND (due > :start OR due IS NULL OR due <= :now)
        ORDER BY open_ended DESC, due DESC LIMIT 1
    """, dict(plate=plate, start=start, end=end, now=now)).fetchone()


def availability(db, plate, start, end, now, exclude=0):
    booking = conflict(db, plate, start, end, now, exclude)
    pause = pause_conflict(db, plate, start, end, now)
    ends = [row["due"] for row in (booking, pause) if row is not None and row["due"] is not None]
    pending = (booking and booking["overdue"]) or (pause and pause["open_ended"])
    return {"available": booking is None and pause is None,
            "expected_after": None if pending or not ends else max(ends),
            "reason": "pause" if pause else "booking" if booking else None}


def vehicle_for(db, data):
    plate = field_text(data, "plate", "plate number", 24)
    vehicle = db.execute("SELECT * FROM vehicles WHERE plate = ? AND removed_at IS NULL", (plate,)).fetchone()
    if not vehicle:
        raise Problem(400, "Select a vehicle by plate.")
    return vehicle


def money(data, field, label, optional=False):
    value = data.get(field, "" if optional else "0")
    if optional and value in ("", None):
        return None
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,7}(?:\.[0-9]{1,2})?", value):
        raise Problem(400, f"Enter a valid {label} with up to two decimal places.")
    whole, _, fraction = value.partition(".")
    return 100 * int(whole) + int(fraction.ljust(2, "0"))


def pause_details(db, data, now):
    vehicle = vehicle_for(db, data)
    reason = data.get("reason")
    if reason not in ("Taken by Owner", "Taken by Operator"):
        raise Problem(400, "Select a pickup reason.")
    taken_by = field_text(data, "taken_by", "person taking the car")
    pickup = timestamp(data.get("pickup"))
    due = timestamp(data["due"]) if data.get("due") else None
    if due is not None and (due <= pickup or due <= now):
        raise Problem(400, "Expected return must be after pickup and in the future.")
    end = NO_END if due is None else due
    if pause_conflict(db, vehicle["plate"], pickup, end, now):
        raise Problem(409, "An existing rental pause overlaps this window.")
    affected = [dict(row) for row in db.execute("""
        SELECT id, pickup, due, booked_by, released_at
        FROM bookings WHERE plate = :plate AND returned_at IS NULL AND cancelled_at IS NULL
        AND COALESCE(released_at, pickup) < :end
        AND (due > :pickup OR (released_at IS NOT NULL AND due <= :now))
        ORDER BY id
    """, dict(plate=vehicle["plate"], end=end, pickup=pickup, now=now))]
    return vehicle, reason, taken_by, pickup, due, affected


def save_pause(db, data, now, preview):
    vehicle, reason, taken_by, pickup, due, affected = pause_details(db, data, now)
    entered_by = operator(db, data, "entered_by", "Recorded by")
    # Include schedule data so a booking changed since preview must be reviewed again.
    reviewed = [[row["id"], row["pickup"], row["due"], row["released_at"]] for row in affected]
    if preview:
        return 200, {"affected": affected, "reviewed": reviewed}, None
    if data.get("reviewed") != reviewed:
        raise Problem(409, "The affected bookings changed. Review the pickup again.")
    model = " ".join(part for part in (vehicle["make"], vehicle["model"]) if part)
    pause = db.execute("""
        INSERT INTO pauses (plate, model, owner, reason, taken_by, pickup, due, entered_by, entered_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (vehicle["plate"], model, vehicle["owner"], reason, taken_by, pickup, due, entered_by, now))
    db.executemany("""
        INSERT INTO booking_conflicts (pause_id, booking_id, pickup, due, booked_by)
        VALUES (?, ?, ?, ?, ?)
    """, [(pause.lastrowid, row["id"], row["pickup"], row["due"], row["booked_by"]) for row in affected])
    return 201, {"id": pause.lastrowid}, None


def resolve_booking(db, row, data, now):
    if row["released_at"] is not None or not db.execute("""
        SELECT 1 FROM booking_conflicts WHERE booking_id = ? AND resolved_at IS NULL
    """, (row["id"],)).fetchone():
        raise Problem(409, "Only a reserved booking that needs attention can be moved.")
    vehicle = vehicle_for(db, data)
    start, end = period(data)
    name = operator(db, data, "changed_by", "Resolved by")
    if end <= now:
        raise Problem(400, "Planned return must be in the future.")
    if not availability(db, vehicle["plate"], start, end, now, row["id"])["available"]:
        raise Problem(409, "That plate is unavailable for the selected period.")
    db.execute("""
        INSERT INTO booking_resolutions (booking_id, old_plate, old_pickup, old_due,
            new_plate, new_pickup, new_due, changed_by, changed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (row["id"], row["plate"], row["pickup"], row["due"], vehicle["plate"], start, end, name, now))
    db.execute("UPDATE bookings SET plate = ?, pickup = ?, due = ? WHERE id = ?",
               (vehicle["plate"], start, end, row["id"]))
    db.execute("UPDATE booking_conflicts SET resolved_at = ? WHERE booking_id = ? AND resolved_at IS NULL",
               (now, row["id"]))
    return 200, {"id": row["id"]}, None


def device_id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{16,80}", value):
        raise Problem(400, "Provide a device identifier.")
    return value


def alerts_for(db, device):
    alerts = [dict(row, bookings=[]) for row in db.execute("""
        SELECT p.id, p.plate, p.model, p.taken_by, p.pickup, p.entered_at, r.read_at
        FROM pauses p LEFT JOIN alert_reads r ON r.pause_id = p.id AND r.device = ?
        WHERE EXISTS (SELECT 1 FROM booking_conflicts c WHERE c.pause_id = p.id)
        ORDER BY p.id DESC
    """, (device,))]
    by_id = {row["id"]: row for row in alerts}
    for row in db.execute("SELECT * FROM booking_conflicts ORDER BY booking_id"):
        by_id[row["pause_id"]]["bookings"].append(dict(row))
    return alerts


def team_with_cars(db, vehicles):
    team = [dict(row, cars=[]) for row in db.execute("SELECT name, active FROM operators ORDER BY name")]
    by_owner = {person_key(person["name"]): person for person in team}
    for vehicle in vehicles:
        owner = person_key(vehicle["owner"])
        if owner == "company-owned" or owner not in by_owner:
            continue
        by_owner[owner]["cars"].append({
            "make": vehicle["make"], "model": vehicle["model"], "plate": vehicle["plate"],
            "color": vehicle["color"], "in_fleet": True,
        })
    for person in team:
        person["cars"].sort(key=lambda car: car["plate"])
        first = next(iter(person["cars"]), {})
        for field in ("make", "model", "plate", "color"):
            person[f"car_{field}"] = first.get(field)
    return team


def dispatch(db, method, path, data, token, device=""):
    now = int(time.time())
    if method == "POST" and path == "/api/v1/login":
        username, password = data.get("username"), data.get("password")
        if not all(isinstance(value, str) for value in (username, password)) or not (
            hmac.compare_digest(username.encode(), TEAM.encode())
            and hmac.compare_digest(password.encode(), PASSWORD.encode())
        ):
            raise Problem(401, "Incorrect team username or password.")
        new_token = secrets.token_urlsafe(32)
        db.execute("DELETE FROM sessions WHERE expires <= ?", (now,))
        db.execute("INSERT INTO sessions VALUES (?, ?)", (new_token, now + 43200))
        return 200, {"token": new_token}, new_token
    if not db.execute("SELECT 1 FROM sessions WHERE token = ? AND expires > ?", (token, now)).fetchone():
        raise Problem(401, "Sign in with the shared team account.")
    if method == "POST" and path == "/api/v1/logout":
        db.execute("DELETE FROM sessions WHERE token = ?", (token,))
        return 200, {}, ""
    if method == "POST" and path == "/api/v1/vehicles":
        return save_vehicle(db, data, now), {}, None
    if method == "POST" and path in ("/api/v1/vehicles/remove", "/api/v1/vehicles/restore"):
        set_vehicle_removed(db, data, now, path.endswith("/remove"))
        return 200, {}, None
    if method == "POST" and path == "/api/v1/owners":
        name = field_text(data, "name", "owner name")
        if name.casefold() == "company-owned" or db.execute(
            "SELECT 1 FROM owners WHERE name = ?", (name,)
        ).fetchone():
            raise Problem(409, "That owner already exists.")
        db.execute("INSERT INTO owners (name) VALUES (?)", (name,))
        if not operator_name_exists(db, name):
            db.execute("INSERT INTO operators (name) VALUES (?)", (name,))
        return 201, {"name": name}, None
    if method == "POST" and path == "/api/v1/operators":
        name = field_text(data, "name", "operator name")
        if operator_name_exists(db, name):
            raise Problem(409, "That operator already exists. Reactivate them if needed.")
        if person_key(name) == "company-owned":
            raise Problem(400, "Use a person's name for the operator.")
        has_car = any(
            field_text(data, key, label, limit, optional=True)
            for key, label, limit in (
                ("car_make", "car make", 80),
                ("car_model", "car model", 80),
                ("car_plate", "plate number", 24),
                ("car_color", "car color", 80),
            )
        )
        db.execute("INSERT INTO operators (name) VALUES (?)", (name,))
        if has_car:
            add_operator_car(db, name, operator_car_details(data), data.get("added_by"), now)
        return 201, {}, None
    if method == "POST" and path == "/api/v1/operators/cars":
        name = field_text(data, "name", "operator name")
        if not db.execute("SELECT 1 FROM operators WHERE name = ?", (name,)).fetchone():
            raise Problem(404, "Operator not found.")
        add_operator_car(db, name, operator_car_details(data), data.get("added_by"), now)
        return 201, {}, None
    if method == "POST" and path == "/api/v1/operators/status":
        name = field_text(data, "name", "operator name")
        active = data.get("active")
        if not isinstance(active, bool):
            raise Problem(400, "Choose whether this operator is active.")
        changed = db.execute("UPDATE operators SET active = ? WHERE name = ?", (active, name))
        if not changed.rowcount:
            raise Problem(404, "Operator not found.")
        return 200, {}, None
    if method == "GET" and path == "/api/v1/dashboard":
        bookings = db.execute("""
            SELECT b.*, v.make, v.model, v.owner AS current_owner, v.removed_at AS vehicle_removed_at, EXISTS (
                SELECT 1 FROM booking_conflicts c WHERE c.booking_id = b.id AND c.resolved_at IS NULL
            ) AS needs_attention
            FROM bookings b JOIN vehicles v USING (plate)
            ORDER BY b.id DESC
        """)
        vehicles = [dict(row) for row in db.execute("""
            SELECT v.*, CASE
                WHEN EXISTS (
                    SELECT 1 FROM bookings b WHERE b.plate = v.plate
                    AND b.released_at IS NOT NULL AND b.returned_at IS NULL
                ) THEN 'Out'
                WHEN EXISTS (
                    SELECT 1 FROM pauses p WHERE p.plate = v.plate
                    AND p.resumed_at IS NULL AND p.pickup <= :now
                ) THEN 'Rentals paused'
                WHEN EXISTS (
                    SELECT 1 FROM bookings b WHERE b.plate = v.plate
                    AND b.returned_at IS NULL AND b.cancelled_at IS NULL
                    AND b.pickup <= :now AND b.due > :now
                ) THEN 'Reserved'
                ELSE 'Available now'
            END AS status
            FROM vehicles v WHERE v.removed_at IS NULL ORDER BY v.model, v.plate
        """, {"now": now})]
        team = team_with_cars(db, vehicles)
        return 200, {
            "now": now,
            "bookings": [dict(row) for row in bookings],
            "vehicles": vehicles,
            "vehicle_activity": [dict(row) for row in db.execute("""
                SELECT plate, action, operator_name, happened_at FROM vehicle_activity ORDER BY id DESC
            """)],
            "removed_vehicles": [dict(row) for row in db.execute("""
                SELECT plate, make, model, removed_at, removed_by FROM vehicles
                WHERE removed_at IS NOT NULL ORDER BY plate
            """)],
            "operators": [row["name"] for row in team if row["active"]],
            "team": team,
            "owners": [row["name"] for row in db.execute("SELECT name FROM owners ORDER BY name")],
            "pauses": [dict(row) for row in db.execute("SELECT * FROM pauses ORDER BY id DESC")],
            "resolutions": [dict(row) for row in db.execute("SELECT * FROM booking_resolutions ORDER BY id DESC")],
            "sample_dp": SAMPLE_DP,
        }, None
    if method == "GET" and path == "/api/v1/alerts":
        return 200, alerts_for(db, device_id(device)), None
    if method == "POST" and path == "/api/v1/alerts/read":
        alert_id = data.get("id")
        if type(alert_id) is not int or not 0 < alert_id < NO_END or not db.execute(
            "SELECT 1 FROM booking_conflicts WHERE pause_id = ?", (alert_id,)
        ).fetchone():
            raise Problem(404, "Alert not found.")
        db.execute("INSERT OR IGNORE INTO alert_reads VALUES (?, ?, ?)", (alert_id, device_id(device), now))
        return 200, {}, None
    if method == "POST" and path in ("/api/v1/pauses/preview", "/api/v1/pauses"):
        return save_pause(db, data, now, path.endswith("/preview"))
    resume = re.fullmatch(r"/api/v1/pauses/([1-9][0-9]{0,17})/resume", path)
    if method == "POST" and resume:
        pause = db.execute("SELECT * FROM pauses WHERE id = ?", (resume[1],)).fetchone()
        if not pause or pause["resumed_at"] is not None:
            raise Problem(409, "This pause is no longer open.")
        if data.get("cancel_scheduled") is True:
            if pause["pickup"] <= now:
                raise Problem(409, "The pickup time has started. Reopen the pause details to record a return.")
            name = operator(db, data, "cancelled_by", "Cancelled by")
            db.execute("UPDATE pauses SET cancelled_by = ?, resumed_at = ? WHERE id = ?",
                       (name, now, pause["id"]))
            db.execute("""
                UPDATE booking_conflicts SET resolved_at = ? WHERE pause_id = ? AND resolved_at IS NULL
            """, (now, pause["id"]))
            return 200, {}, None
        if pause["pickup"] > now:
            raise Problem(409, "The planned pickup has not started.")
        name = operator(db, data, "returned_by", "Returned by")
        db.execute("""
            UPDATE pauses SET returned_by = ?, returned_at = ?, resumed_at = ? WHERE id = ?
        """, (name, now, now, pause["id"]))
        return 200, {}, None
    if method == "POST" and path == "/api/v1/availability":
        start, end = period(data)
        exclude = data.get("exclude", 0)
        if type(exclude) is not int or not 0 <= exclude < NO_END:
            raise Problem(400, "Invalid booking identifier.")
        plates = [row["plate"] for row in db.execute("SELECT plate FROM vehicles WHERE removed_at IS NULL ORDER BY plate")]
        result = {plate: availability(db, plate, start, end, now, exclude) for plate in plates}
        return 200, result, None
    if method == "POST" and path == "/api/v1/bookings":
        start, end = period(data)
        if end <= now:
            raise Problem(400, "Planned return must be in the future.")
        vehicle = vehicle_for(db, data)
        plate = vehicle["plate"]
        name = operator(db, data, "booked_by", "Booked by")
        if not availability(db, plate, start, end, now)["available"]:
            raise Problem(409, "That plate is unavailable for the selected period.")
        total = money(data, "rental_total", "rental total", optional=True)
        received = money(data, "dp_received", "amount received")
        if total is not None and received > total:
            raise Problem(400, "Amount received cannot exceed the rental total.")
        required = min(SAMPLE_DP, total) if total is not None else SAMPLE_DP
        booking = db.execute("""
            INSERT INTO bookings (plate, pickup, due, booked_by, booked_at, rental_total,
                                  dp_required, dp_received, owner_at_booking)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (plate, start, end, name, now, total, required, received, vehicle["owner"]))
        return 201, {"id": booking.lastrowid}, None
    action = re.fullmatch(r"/api/v1/bookings/([1-9][0-9]{0,17})/(release|return|resolve|cancel)", path)
    if method == "POST" and action:
        booking_id, step = action.groups()
        row = db.execute("SELECT * FROM bookings WHERE id = ?", (booking_id,)).fetchone()
        if not row:
            raise Problem(404, "Booking not found.")
        if row["cancelled_at"] is not None:
            raise Problem(409, "This booking has already been cancelled.")
        if step == "cancel":
            if row["released_at"] is not None:
                raise Problem(409, "Only reservations that have not been released can be cancelled.")
            if data.get("cancellation_fee_paid") is not True:
                raise Problem(400, "Confirm that the customer has paid the cancellation fee.")
            name = operator(db, data, "cancelled_by", "Cancelled by")
            db.execute("""
                UPDATE bookings SET cancelled_at = ?, cancelled_by = ?, cancellation_fee_paid = 1
                WHERE id = ?
            """, (now, name, row["id"]))
            db.execute("UPDATE booking_conflicts SET resolved_at = ? WHERE booking_id = ? AND resolved_at IS NULL",
                       (now, row["id"]))
            return 200, {"id": row["id"]}, None
        if step == "resolve":
            return resolve_booking(db, row, data, now)
        if step == "release":
            if row["released_at"] is not None:
                raise Problem(409, "This booking has already been released.")
            if db.execute("SELECT removed_at FROM vehicles WHERE plate = ?", (row["plate"],)).fetchone()["removed_at"]:
                raise Problem(409, "Restore this car or assign an active car before release.")
            name = operator(db, data, "released_by", "Released by")
            vehicle_out = db.execute("""
                SELECT 1 FROM bookings WHERE plate = ? AND released_at IS NOT NULL
                AND returned_at IS NULL
            """, (row["plate"],)).fetchone()
            end = row["due"] if row["due"] > now else NO_END
            if vehicle_out or not availability(db, row["plate"], now, end, now, row["id"])["available"]:
                raise Problem(409, "The plate is out or a reservation or rental pause overlaps the release.")
            db.execute("UPDATE bookings SET released_by = ?, released_at = ? WHERE id = ?",
                       (name, now, booking_id))
        else:
            if row["released_at"] is None or row["returned_at"] is not None:
                raise Problem(409, "Only a released booking can be marked returned.")
            name = operator(db, data, "returned_by", "Returned by")
            db.execute("UPDATE bookings SET returned_by = ?, returned_at = ? WHERE id = ?",
                       (name, now, booking_id))
            db.execute("UPDATE booking_conflicts SET resolved_at = ? WHERE booking_id = ? AND resolved_at IS NULL",
                       (now, booking_id))
        return 200, {"id": row["id"]}, None
    raise Problem(404, "Endpoint not found.")


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, body, content_type, cookie=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; frame-ancestors 'none'; base-uri 'none'")
        if cookie is not None:
            age = 43200 if cookie else 0
            self.send_header("Set-Cookie", f"fleet_session={cookie}; Path=/api/v1; HttpOnly; SameSite=Strict; Max-Age={age}")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.handle_request()

    def do_POST(self):
        self.handle_request()

    def handle_request(self):
        try:
            host = self.headers.get("Host", "")
            allowed = {f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}"}
            if host not in allowed:
                raise Problem(403, "Use the local app URL.")
            asset_path = self.path.partition("?")[0]
            if self.command == "GET" and asset_path in ASSETS:
                name, kind = ASSETS[asset_path]
                self.respond(200, (ROOT / "web" / name).read_bytes(), kind)
                return
            data = {}
            if self.command == "POST":
                if self.headers.get("Origin") not in (None, f"http://{host}"):
                    raise Problem(403, "Request origin is not allowed.")
                if self.headers.get_content_type() != "application/json":
                    raise Problem(415, "Send JSON.")
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 8192:
                    raise Problem(400, "Invalid request size.")
                data = json.loads(self.rfile.read(size))
                if not isinstance(data, dict):
                    raise Problem(400, "Send a JSON object.")
            auth = self.headers.get("Authorization", "")
            cookies = SimpleCookie(self.headers.get("Cookie", ""))
            token = auth[7:] if auth.startswith("Bearer ") else (
                cookies["fleet_session"].value if "fleet_session" in cookies else ""
            )
            with closing(connect()) as db, db:
                # Lock before reading any state that a later write depends on.
                read_post = self.path in ("/api/v1/availability", "/api/v1/pauses/preview")
                db.execute("BEGIN IMMEDIATE" if self.command == "POST" and not read_post else "BEGIN")
                status, result, cookie = dispatch(db, self.command, self.path, data, token,
                                                  self.headers.get("X-Fleet-Device", ""))
                if cookie and self.headers.get("Origin"):
                    result = {}
            self.respond(status, json.dumps(result).encode(), "application/json", cookie)
        except (ValueError, UnicodeError):
            self.respond(400, b'{"error":"Invalid request data."}', "application/json")
        except Problem as error:
            self.respond(error.status, json.dumps({"error": str(error)}).encode(), "application/json")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--db", default=str(ROOT / ".data" / "fleet.sqlite3"))
    args = parser.parse_args()
    DB = args.db
    initialize()
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        print(f"Local URL http://127.0.0.1:{server.server_port}", flush=True)
        server.serve_forever()

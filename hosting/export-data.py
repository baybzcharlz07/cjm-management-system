"""Export the saved SQLite records for import into a fresh CJM MySQL schema."""
import argparse
import sqlite3
from contextlib import closing
from pathlib import Path

TABLES = (
    "operators", "owners", "vehicles", "operator_cars", "bookings", "pauses",
    "booking_conflicts", "booking_resolutions", "alert_reads", "vehicle_activity",
)


def literal(value):
    if value is None:
        return "NULL"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str):
        return "CONVERT(X'" + value.encode("utf-8").hex() + "' USING utf8mb4)"
    raise TypeError(f"Unexpected SQLite value type: {type(value).__name__}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    uri = args.database.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as database:
        database.execute("BEGIN")
        if database.execute("PRAGMA integrity_check").fetchone() != ("ok",):
            raise SystemExit("SQLite integrity check failed.")
        if database.execute("PRAGMA foreign_key_check").fetchone():
            raise SystemExit("SQLite contains invalid foreign keys.")
        with open(args.output, "x", encoding="utf-8", opener=private_file) as output:
            output.write("START TRANSACTION;\n")
            for table in TABLES:
                result = database.execute(f'SELECT * FROM "{table}"')
                columns = ", ".join(f"`{column[0]}`" for column in result.description)
                count = 0
                for row in result:
                    values = ", ".join(map(literal, row))
                    output.write(f"INSERT INTO `{table}` ({columns}) VALUES ({values});\n")
                    count += 1
                print(f"{table}: {count}")
            output.write("COMMIT;\n")


def private_file(path, flags):
    import os
    return os.open(path, flags, 0o600)


if __name__ == "__main__":
    main()

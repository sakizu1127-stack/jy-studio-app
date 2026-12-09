"""Generic UTF-8-BOM CSV sheet addressed by a key column (no fixed headers).

Usage:
  sheet_local.py init <csv> --headers "a,b,c"
  sheet_local.py add-row <csv> --key-col COL --key ID [--set col=value]...
  sheet_local.py set <csv> --key-col COL --key ID --col COL2 (--value V | --value-file F) [--overwrite] [--create-row]
  sheet_local.py add-col <csv> --col NAME
  sheet_local.py get <csv> [--key-col COL --key ID] [--col COL2] [--json]

Exit codes: 0 ok, 1 conflict (duplicate key, missing row, non-empty target), 2 usage or input error.
"""
import argparse
import csv
import io
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _common import atomic_write_text, emit, fail  # noqa: E402

ENCODING = "utf-8-sig"


def read_table(path):
    if not os.path.isfile(path):
        fail("no such sheet: %s" % path)
    with open(path, encoding=ENCODING, newline="") as handle:
        rows = list(csv.reader(handle))
    if not rows:
        fail("sheet has no header row: %s" % path)
    return rows[0], rows[1:]


def write_table(path, header, rows):
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer, lineterminator="\r\n")
    writer.writerow(header)
    for row in rows:
        writer.writerow(row + [""] * (len(header) - len(row)))
    atomic_write_text(path, "\ufeff" + buffer.getvalue(), encoding="utf-8")


def column_index(header, col):
    if col not in header:
        fail("no such column %r (columns: %s)" % (col, ", ".join(header)))
    return header.index(col)


def find_row(header, rows, key_col, key):
    index = column_index(header, key_col)
    matches = [i for i, row in enumerate(rows) if len(row) > index and row[index] == key]
    if len(matches) > 1:
        fail("key %r appears %d times in column %r" % (key, len(matches), key_col), 1)
    return matches[0] if matches else None


def cmd_init(args):
    if os.path.exists(args.csv):
        fail("sheet already exists: %s" % args.csv)
    header = [h.strip() for h in args.headers.split(",") if h.strip()]
    if not header or len(set(header)) != len(header):
        fail("--headers must be non-empty and unique")
    write_table(args.csv, header, [])
    emit({"csv": args.csv, "columns": header}, args.json, "created %s (%d columns)" % (args.csv, len(header)))
    return 0


def cmd_add_row(args):
    header, rows = read_table(args.csv)
    if find_row(header, rows, args.key_col, args.key) is not None:
        fail("key %r already present" % args.key, 1)
    row = [""] * len(header)
    row[column_index(header, args.key_col)] = args.key
    for item in args.set_values or []:
        if "=" not in item:
            fail("--set expects col=value, got %r" % item)
        col, value = item.split("=", 1)
        row[column_index(header, col)] = value
    rows.append(row)
    write_table(args.csv, header, rows)
    emit({"key": args.key, "added": True}, args.json, "added row %s" % args.key)
    return 0


def cmd_set(args):
    header, rows = read_table(args.csv)
    column_index(header, args.col)
    if args.value_file is not None:
        with open(args.value_file, encoding="utf-8", newline="") as handle:
            value = handle.read()
    elif args.value is not None:
        value = args.value
    else:
        fail("one of --value or --value-file is required")
    index = find_row(header, rows, args.key_col, args.key)
    if index is None:
        if not args.create_row:
            fail("no row with %s=%r (use --create-row)" % (args.key_col, args.key), 1)
        row = [""] * len(header)
        row[column_index(header, args.key_col)] = args.key
        rows.append(row)
        index = len(rows) - 1
    target = column_index(header, args.col)
    row = rows[index]
    if len(row) < len(header):
        row.extend([""] * (len(header) - len(row)))
    old = row[target]
    if old and old != value and not args.overwrite:
        sys.stderr.write("error: %s/%s already holds a value; old value:\n%s\n" % (args.key, args.col, old))
        sys.exit(1)
    row[target] = value
    write_table(args.csv, header, rows)
    emit({"key": args.key, "col": args.col, "old": old, "new": value}, args.json,
         "set %s/%s (%d chars)" % (args.key, args.col, len(value)))
    return 0


def cmd_add_col(args):
    header, rows = read_table(args.csv)
    if args.col in header:
        emit({"col": args.col, "added": False}, args.json, "column %s already present" % args.col)
        return 0
    header = header + [args.col]
    write_table(args.csv, header, rows)
    emit({"col": args.col, "added": True}, args.json, "added column %s" % args.col)
    return 0


def cmd_get(args):
    header, rows = read_table(args.csv)
    if args.key_col or args.key:
        if not (args.key_col and args.key):
            fail("--key-col and --key go together")
        index = find_row(header, rows, args.key_col, args.key)
        if index is None:
            fail("no row with %s=%r" % (args.key_col, args.key), 1)
        rows = [rows[index]]
    cols = [column_index(header, args.col)] if args.col else list(range(len(header)))
    records = [{header[i]: (row[i] if i < len(row) else "") for i in cols} for row in rows]
    if args.json:
        emit(records, True)
        return 0
    lines = []
    for record in records:
        lines.append("\n".join("%s: %s" % (k, v) for k, v in record.items()))
    emit(None, False, "\n\n".join(lines) if lines else "no rows")
    return 0


def build_parser():
    parser = argparse.ArgumentParser(description="Key-addressed CSV sheet.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    def common(p):
        p.add_argument("csv")
        p.add_argument("--json", action="store_true")

    p = sub.add_parser("init")
    common(p)
    p.add_argument("--headers", required=True)
    p.set_defaults(func=cmd_init)

    p = sub.add_parser("add-row")
    common(p)
    p.add_argument("--key-col", required=True)
    p.add_argument("--key", required=True)
    p.add_argument("--set", dest="set_values", action="append")
    p.set_defaults(func=cmd_add_row)

    p = sub.add_parser("set")
    common(p)
    p.add_argument("--key-col", required=True)
    p.add_argument("--key", required=True)
    p.add_argument("--col", required=True)
    group = p.add_mutually_exclusive_group()
    group.add_argument("--value")
    group.add_argument("--value-file")
    p.add_argument("--overwrite", action="store_true")
    p.add_argument("--create-row", action="store_true")
    p.set_defaults(func=cmd_set)

    p = sub.add_parser("add-col")
    common(p)
    p.add_argument("--col", required=True)
    p.set_defaults(func=cmd_add_col)

    p = sub.add_parser("get")
    common(p)
    p.add_argument("--key-col")
    p.add_argument("--key")
    p.add_argument("--col")
    p.set_defaults(func=cmd_get)
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())

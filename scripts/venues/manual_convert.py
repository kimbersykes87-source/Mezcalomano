#!/usr/bin/env python3
"""Turn the hand-downloaded licence files that Node cannot read (old .xls, UTF-16 text, PDF reports) into plain UTF-8 CSVs
next to them in .cache/venues/licences/manual/, so licences_ingest.mjs reads every manual source the same way.
Cache only: the outputs hold licensee names and never go into the repository.
Needs pandas, xlrd and pdfplumber. Usage: python3 -I scripts/venues/manual_convert.py [MA IN ND HI]"""
import csv, os, sys

import pandas as pd
import pdfplumber

DIR = os.path.join(".cache", "venues", "licences", "manual")


def write(name, rows, cols):
    out = os.path.join(DIR, name)
    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=cols)
        w.writeheader()
        w.writerows(rows)
    print(f"{name}: {len(rows)} rows")


def ma():
    # ABCC "Retail Active License Report" (all towns). Crystal Reports .xls: the header is the second row.
    df = pd.read_excel(os.path.join(DIR, "MA_retail.xls"), dtype=str, header=1).fillna("")
    write("MA_statewide.csv", df.to_dict("records"), list(df.columns))


def indiana():
    # ATC permit database, Tableau crosstab export: UTF-16, tab separated.
    df = pd.read_csv(os.path.join(DIR, "IN.csv"), sep="\t", encoding="utf-16", dtype=str).fillna("")
    df.columns = [c.strip() for c in df.columns]
    write("IN_utf8.csv", df.to_dict("records"), list(df.columns))


def pdf_rows(path, cols, key, header_word, same_record_gap):
    """Rows from a fixed-column PDF report. cols maps a field to the x where its column starts. A new record starts on a
    line whose `key` column is filled; later lines within same_record_gap points add wrapped text to the same fields."""
    starts = sorted(cols.items(), key=lambda kv: kv[1])
    def field_of(x):
        f = starts[0][0]
        for name, x0 in starts:
            if x >= x0 - 3:
                f = name
        return f
    rows, cur, first_top = [], None, 0
    with pdfplumber.open(path) as pdf:
        for page in pdf.pages:
            words = page.extract_words()
            head = [w for w in words if w["text"] == header_word]
            body_top = (head[0]["bottom"] + 4) if head else 0
            # A line is every word within 4 points of the line's first word (cells in one row sit 1 to 3 points apart).
            lines = []
            for w in sorted((w for w in words if body_top <= w["top"] <= page.height - 30), key=lambda w: w["top"]):
                if lines and w["top"] - lines[-1][0]["top"] <= 4:
                    lines[-1].append(w)
                else:
                    lines.append([w])
            for ws in lines:
                ws.sort(key=lambda w: w["x0"])
                cells = {}
                for w in ws:
                    cells.setdefault(field_of(w["x0"]), []).append(w["text"])
                top = ws[0]["top"]
                if key in cells:
                    if cur:
                        rows.append(cur)
                    cur, first_top = {k: " ".join(v) for k, v in cells.items()}, top
                elif cur and top - first_top <= same_record_gap:
                    for k, v in cells.items():
                        cur[k] = (cur.get(k, "") + " " + " ".join(v)).strip()
    if cur:
        rows.append(cur)
    return rows


def nd():
    # Attorney General "License List", retail alcoholic beverage licences (type A), one premises address per licence. The
    # mailing address sits under the legal name, so only the first line and the wrapped trading name (within 12 points) count.
    cols = {"licence": 18, "legal_name": 60, "dba": 205, "address": 290, "city": 380, "county": 448, "state": 499,
            "zip": 525, "phone": 575, "expires": 655, "status": 700}
    rows = pdf_rows(os.path.join(DIR, "ND.pdf"), cols, "licence", "Number", 12)
    rows = [r for r in rows if r.get("licence", "").startswith("AA")]
    for r in rows:
        r["legal_name"] = r.get("legal_name", "").split(" PO BOX")[0]
    write("ND.csv", rows, list(cols))


def hi_maui():
    # Maui County Department of Liquor Control, list of licensees by trading name (fiscal year 2026-2027).
    cols = {"lic": 22, "trade_name": 53, "licensee": 281, "location": 455, "town": 629, "phone": 728, "class_kind": 830, "cat": 912}
    rows = pdf_rows(os.path.join(DIR, "HI_maui.pdf"), cols, "lic", "LIC", 16)
    rows = [r for r in rows if r.get("lic", "").isdigit()]
    write("HI_maui.csv", rows, list(cols))


JOBS = {"MA": ma, "IN": indiana, "ND": nd, "HI": hi_maui}
for st in (sys.argv[1:] or list(JOBS)):
    JOBS[st.upper()]()

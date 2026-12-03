#!/usr/bin/env python3
"""List the foreign Overture places whose region code collides with a US state code (WA Western Australia, NH Noord-Holland,
SC Santa Catarina, ...). Writes non_us_place_ids.json (place ids) and non_us_city_keys.json ("city|ST" keys that occur only
abroad), which the export and staging use as a second guard after the US-only extract.
Usage: python3 -I scripts/venues/overture_non_us.py out_dir [--release 2026-11-18.0]"""
import json, os, re, sys, urllib.request
import duckdb

args = sys.argv[1:]
release = "2026-11-18.0"
if "--release" in args:
    i = args.index("--release"); release = args[i + 1]; del args[i:i + 2]
out_dir = args[0]
STATES = ("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD "
          "TN TX UT VT VA WA WV WI WY").split()
base = "https://overturemaps-us-west-2.s3.amazonaws.com"
listing = urllib.request.urlopen(f"{base}/?list-type=2&prefix=release/{release}/theme=places/type=place/").read().decode()
files = [f"{base}/{k}" for k in re.findall(r"<Key>([^<]+\.parquet)</Key>", listing)]
con = duckdb.connect()
con.execute("INSTALL httpfs; LOAD httpfs; SET enable_progress_bar=false; SET memory_limit='3GB'; SET threads=2; SET temp_directory='/tmp/duck';")
codes = ",".join(f"'{s}'" for s in STATES)
src = f"read_parquet([{','.join(repr(f) for f in files)}])"
# Aggregate in SQL: the US side has tens of millions of rows and must never be fetched into Python.
base_sql = f"""
  SELECT id, lower(trim(coalesce(addresses[1].locality, ''))) || '|' || replace(addresses[1].region, 'US-', '') AS key,
         (addresses[1].country = 'US' AND bbox.xmin BETWEEN -180 AND -60 AND bbox.ymin BETWEEN 15 AND 72) AS us
  FROM {src}
  WHERE addresses[1].region IN ({codes}) OR addresses[1].region IN ({",".join(f"'US-{s}'" for s in STATES)})"""
con.execute(f"CREATE TEMP TABLE t AS {base_sql}")
foreign_ids = [r[0] for r in con.execute("SELECT id FROM t WHERE NOT us ORDER BY id").fetchall()]
only = [r[0] for r in con.execute("SELECT key FROM t GROUP BY key HAVING NOT bool_or(us) ORDER BY key").fetchall()]
os.makedirs(out_dir, exist_ok=True)
json.dump(foreign_ids, open(os.path.join(out_dir, "non_us_place_ids.json"), "w"))
json.dump(only, open(os.path.join(out_dir, "non_us_city_keys.json"), "w"))
print(f"foreign places with a US-like region code: {len(foreign_ids)}; city keys found only abroad: {len(only)}")

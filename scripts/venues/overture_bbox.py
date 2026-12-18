#!/usr/bin/env python3
"""Overture places with a website inside one bounding box, as JSON on stdout. Used by google_leads.mjs (match step)
to find a lead's own website without paying Google for it. Overture places are CDLA Permissive 2.0 (some ODbL);
the Overture id is stored on the lead for attribution.

Usage: python3 -I scripts/venues/overture_bbox.py WEST SOUTH EAST NORTH [--release 2026-12-16.0]
Without --release the newest release on the public S3 bucket is used. Needs: pip install duckdb.
Output: {"release", "places": [{"id", "name", "website", "address", "city", "region", "zip", "lat", "lng", "status"}, ...]}
"""
import json, re, sys, urllib.request
import duckdb

args = sys.argv[1:]
release = None
if "--release" in args:
    i = args.index("--release"); release = args[i + 1]; del args[i:i + 2]
west, south, east, north = (float(a) for a in args[:4])
assert west < east and south < north, "bbox must be WEST SOUTH EAST NORTH"
assert (east - west) * (north - south) < 4, "bbox too large (keep it to one metro)"

if not release:
    listing = urllib.request.urlopen("https://overturemaps-us-west-2.s3.amazonaws.com/?list-type=2&prefix=release/&delimiter=/", timeout=60).read().decode()
    releases = sorted(re.findall(r"<Prefix>release/(\d{4}-\d{2}-\d{2}\.\d+)/</Prefix>", listing))
    assert releases, "no Overture releases listed"
    release = releases[-1]

con = duckdb.connect()
con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2'; SET enable_progress_bar=false;")
rows = con.execute(f"""
  SELECT id, names.primary AS name, websites[1] AS website, addresses[1].freeform AS address, addresses[1].locality AS city,
         addresses[1].region AS region, addresses[1].postcode AS zip, (bbox.ymin + bbox.ymax) / 2 AS lat, (bbox.xmin + bbox.xmax) / 2 AS lng, operating_status AS status
  FROM read_parquet('s3://overturemaps-us-west-2/release/{release}/theme=places/type=place/*', hive_partitioning=1)
  WHERE bbox.xmin BETWEEN ? AND ? AND bbox.ymin BETWEEN ? AND ? AND websites IS NOT NULL AND len(websites) > 0
""", [west, east, south, north]).fetchall()
out = [{"id": r[0], "name": r[1], "website": r[2], "address": r[3], "city": r[4], "region": (r[5] or "").replace("US-", "") or None,
        "zip": r[6], "lat": r[7], "lng": r[8], "status": r[9]} for r in rows if r[1] and r[2]]
json.dump({"release": release, "places": out}, sys.stdout)

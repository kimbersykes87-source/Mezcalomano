#!/usr/bin/env python3
"""Overture places extract for the venues work, US only (rewritten 2026-12-02; the q3 to q6 queries of November lived in /tmp
and were lost with the container).

Overture region codes are not unique worldwide (WA is also Western Australia, NH Noord-Holland, SC, PA, MS, MT and AL are also
Brazilian states), so rows are kept only when the address country is US AND the point lies inside the US bounding area.
Keeps places with a bar, restaurant, hotel, store or drink category, or a name that says mezcal, agave, maguey, Oaxaca, cantina.

Output CSV columns: id, name, category, website, email, address, city, region, zip, lat, lng, operating_status.
Usage: python3 -I scripts/venues/overture_extract.py out.csv STATE [STATE ...] [--release 2026-11-18.0]
"""
import sys, time, urllib.request, re
import duckdb

args = sys.argv[1:]
release = "2026-11-18.0"
if "--release" in args:
    i = args.index("--release"); release = args[i + 1]; del args[i:i + 2]
out, states = args[0], [s.upper() for s in args[1:]]
assert states, "give at least one state"

base = "https://overturemaps-us-west-2.s3.amazonaws.com"
listing = urllib.request.urlopen(f"{base}/?list-type=2&prefix=release/{release}/theme=places/type=place/").read().decode()
files = [f"{base}/{k}" for k in re.findall(r"<Key>([^<]+\.parquet)</Key>", listing)]
assert files, "no parquet files listed"

CATS = ("bar|pub|lounge|speakeasy|tavern|restaurant|taco|tex|cantina|hotel|resort|inn|liquor|wine|spirits|beverage|bottle|alcohol|"
        "brewery|distillery|winery|grocery|market|deli|food|cafe|bistro|brasserie|grill|steak|seafood|music_venue|event_venue|nightclub")
NAME = "mezcal|agave|maguey|oaxac|cantina|taquer|tequila"
# Region codes are 'CA' in older releases and 'US-CA' from 2026-11; both are matched and written as 'CA'.
st_list = ",".join(f"'{s}','US-{s}'" for s in states)

con = duckdb.connect()
con.execute("INSTALL httpfs; LOAD httpfs; SET enable_progress_bar=false; SET memory_limit='1500MB'; SET threads=2; SET preserve_insertion_order=false;")
t = time.time()
con.execute(f"""
COPY (
  SELECT id,
         names.primary AS name,
         taxonomy.primary AS category,
         websites[1] AS website,
         emails[1] AS email,
         addresses[1].freeform AS address,
         addresses[1].locality AS city,
         replace(addresses[1].region, 'US-', '') AS region,
         addresses[1].postcode AS zip,
         ROUND((bbox.ymin + bbox.ymax) / 2, 6) AS lat,
         ROUND((bbox.xmin + bbox.xmax) / 2, 6) AS lng,
         operating_status
  FROM read_parquet([{",".join(repr(f) for f in files)}])
  WHERE addresses[1].country = 'US'
    AND addresses[1].region IN ({st_list})
    AND bbox.xmin BETWEEN -180 AND -60 AND bbox.ymin BETWEEN 15 AND 72
    AND (regexp_matches(coalesce(taxonomy.primary, ''), '{CATS}')
         OR regexp_matches(lower(coalesce(names.primary, '')), '{NAME}'))
) TO '{out}' (HEADER, DELIMITER ',')
""")
n = con.execute(f"SELECT count(*) FROM read_csv_auto('{out}')").fetchone()[0]
print(f"{out}: {n} places for {len(states)} states in {time.time() - t:.0f}s (release {release})")

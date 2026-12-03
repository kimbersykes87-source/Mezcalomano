#!/usr/bin/env python3
"""Build a city sweep job list from an Overture places CSV (bar research, city by city).
Keeps independent places with a website in one city whose category is likely to pour mezcal
(Mexican, cocktail bar, Latin American, lounge, speakeasy) or whose name says mezcal, agave, maguey or Oaxaca.
Usage: python3 -I scripts/venues/city_jobs.py places.csv STATE "City" out.json [skip_sites.json] [bars]
With "bars" it takes general bars, pubs, wine bars and taverns instead (the second, deeper pass)."""
import csv, json, re, sys, collections
from urllib.parse import urlparse

places, state, city, out = sys.argv[1:5]
skip = set(json.load(open(sys.argv[5]))) if len(sys.argv) > 5 else set()
CATS = {"mexican_restaurant", "cocktail_bar", "latin_american_restaurant", "lounge", "speakeasy", "oaxacan_restaurant"}
if len(sys.argv) > 6 and sys.argv[6] == "bars":
    CATS = {"bar", "pub", "wine_bar", "dive_bar", "sports_bar", "tavern", "beer_bar", "gastropub", "hotel_bar", "rooftop_bar", "whiskey_bar", "tiki_bar"}
NAME = re.compile(r"\b(mezcal|mezcaler[ií]a|agave|maguey|oaxac)", re.I)
BAD = re.compile(r"(facebook|instagram|yelp|doordash|ubereats|grubhub|linktr|toasttab|square\.site)\.", re.I)
rows = list(csv.DictReader(open(places, encoding="utf-8")))
key = lambda n: re.sub(r"[^a-z ]", "", (n or "").lower()).strip()
counts = collections.Counter(key(r["name"]) for r in rows)
jobs, seen = [], set(skip)
for r in rows:
    if r["region"] != state or r["city"].strip().lower() != city.lower() or not r["website"]:
        continue
    if r["category"] not in CATS and not NAME.search(r["name"] or ""):
        continue
    if counts[key(r["name"])] >= 4 or BAD.search(r["website"]):
        continue
    try:
        u = urlparse(r["website"] if r["website"].startswith("http") else "https://" + r["website"])
    except ValueError:
        continue
    host = u.netloc.lower().removeprefix("www.")
    if not host or host in seen:
        continue
    seen.add(host)
    kind = "bar" if "bar" in r["category"] or r["category"] in ("lounge", "speakeasy", "pub", "tavern", "gastropub") else "restaurant"
    jobs.append({"group": f"city {city}", "state": state, "type": kind, "name": r["name"], "website": f"https://{u.netloc}", "city": city,
                 "category": r["category"], "lat": r["lat"], "lng": r["lng"], "place_id": r["id"]})
json.dump(jobs, open(out, "w"))
print(f"{state} {city}: {len(jobs)} jobs")

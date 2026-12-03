#!/usr/bin/env python3
"""Deeper sweep for a thin Agave in the City city: every place within RADIUS km of the city's centre (suburbs
included, whatever their locality name), across bars, Mexican and Latin restaurants, cocktail and hotel bars,
that no earlier sweep has read. Writes bar jobs and a store list.
Usage: python3 -I scripts/venues/deep_jobs.py places.csv "City" jobs_out.json stores_out.json [radius_km] [wide]"""
import csv, glob, json, math, os, re, statistics, sys
from urllib.parse import urlparse

places, city, out_jobs, out_stores = sys.argv[1:5]
RADIUS = float(sys.argv[5]) if len(sys.argv) > 5 else 30.0
cfg = next(c for c in json.load(open(os.environ.get("AITC_FILE", "data/aitc_40_cities.json")))["cities"] if c["city"] == city)
locs = {l.lower() for l in cfg["localities"]}
BAR = {"bar", "pub", "wine_bar", "dive_bar", "sports_bar", "tavern", "beer_bar", "gastropub", "hotel_bar", "rooftop_bar",
       "whiskey_bar", "tiki_bar", "cocktail_bar", "lounge", "speakeasy", "tapas_bar", "gay_bar", "bar_and_grill_restaurant"}
FOOD = {"mexican_restaurant", "latin_american_restaurant", "oaxacan_restaurant", "taco_restaurant", "texmex_restaurant",
        "spanish_restaurant", "peruvian_restaurant", "salvadoran_restaurant", "southwestern_restaurant", "new_mexican_restaurant",
        "guatemalan_restaurant", "colombian_restaurant", "hotel", "resort"}
# "wide" (third pass): sit-down restaurants with a bar program, which sometimes carry a short mezcal list.
if len(sys.argv) > 6 and sys.argv[6] == "wide":
    BAR = {"bar_and_grill_restaurant", "steakhouse", "gastropub", "brasserie", "bistro"}
    FOOD = {"restaurant", "american_restaurant", "new_american_restaurant", "seafood_restaurant", "southern_american_restaurant",
            "mediterranean_restaurant", "french_restaurant", "italian_restaurant", "comfort_food_restaurant", "fusion_restaurant",
            "asian_fusion_restaurant", "cajun_and_creole_restaurant", "hawaiian_restaurant", "barbecue_restaurant",
            "caribbean_restaurant", "cuban_restaurant", "brazilian_restaurant", "argentine_restaurant", "event_venue", "music_venue",
            "boutique_hotel", "inn"}
NAME = re.compile(r"\b(mezcal|mezcaler[ií]a|agave|maguey|oaxac|cantina|taquer[ií]a|tequila)", re.I)
STORE = re.compile(r"(liquor|wine_store|wine_shop|spirits|beverage_store|bottle_shop|alcohol)", re.I)
SKIPCAT = re.compile(r"(supplier|wholesale|distribut|manufactur|distillery|brewery|winery)", re.I)
BAD = re.compile(r"(facebook|instagram|yelp|doordash|ubereats|grubhub|linktr|toasttab|square\.site|drizly|instacart|totalwine|bevmo|binnys)\.", re.I)

def host_of(w):
    try:
        u = urlparse(w if w.startswith("http") else "https://" + w)
        return u.netloc.lower().removeprefix("www."), u.netloc
    except ValueError:
        return None, None

seen = set(json.load(open(".cache/venues/city/done_hosts.json"))) if os.path.exists(".cache/venues/city/done_hosts.json") else set()
for f in glob.glob(".cache/venues/city/jobs_*.json"):
    for j in json.load(open(f)):
        seen.add(host_of(j["website"])[0])
for f in glob.glob(".cache/venues/city/stores_*.json"):
    for s in json.load(open(f)):
        seen.add(s["host"])

# Two passes so the full US extract never sits in memory: find the centre, then keep only places near it.
core = [(float(r["lat"]), float(r["lng"])) for r in csv.DictReader(open(places, encoding="utf-8"))
        if r["lat"] and r["lng"] and r["region"] == cfg["state"] and r["city"].strip().lower() in locs]
lat0 = statistics.median(p[0] for p in core)
lng0 = statistics.median(p[1] for p in core)
box = RADIUS / 80.0 + 0.1
rows = [r for r in csv.DictReader(open(places, encoding="utf-8"))
        if r["lat"] and r["lng"] and abs(float(r["lat"]) - lat0) < box and abs(float(r["lng"]) - lng0) < box * 1.6]
def km(r):
    a, b = math.radians(float(r["lat"]) - lat0), math.radians(float(r["lng"]) - lng0)
    return 6371 * 2 * math.asin(math.sqrt(math.sin(a / 2) ** 2 + math.cos(math.radians(lat0)) * math.cos(math.radians(float(r["lat"]))) * math.sin(b / 2) ** 2))
key = lambda n: re.sub(r"[^a-z ]", "", (n or "").lower()).strip()
counts = {}
for r in rows:
    counts[key(r["name"])] = counts.get(key(r["name"]), 0) + 1

jobs, stores, taken = [], [], set()
for r in rows:
    if not r["website"] or BAD.search(r["website"]) or counts[key(r["name"])] >= 4:
        continue
    cat = r["category"] or ""
    is_store = bool(STORE.search(cat)) and not SKIPCAT.search(cat)
    if not (is_store or cat in BAR or cat in FOOD or NAME.search(r["name"] or "")):
        continue
    if km(r) > RADIUS:
        continue
    host, netloc = host_of(r["website"])
    if not host or host in seen or host in taken:
        continue
    taken.add(host)
    if is_store:
        stores.append({"host": host, "site": f"https://{netloc}", "name": r["name"], "locality": r["city"], "category": cat, "place_id": r["id"]})
    else:
        kind = "bar" if cat in BAR else "restaurant"
        jobs.append({"group": f"city {cfg['city']} deep", "state": cfg["state"], "type": kind, "name": r["name"], "website": f"https://{netloc}",
                     "city": cfg["city"], "locality": r["city"], "category": cat, "lat": r["lat"], "lng": r["lng"], "place_id": r["id"]})
json.dump(jobs, open(out_jobs, "w"))
json.dump(stores, open(out_stores, "w"))
print(f"{city}: centre {lat0:.3f},{lng0:.3f} radius {RADIUS} km, new bar jobs {len(jobs)}, new stores {len(stores)}")

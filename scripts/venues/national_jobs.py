#!/usr/bin/env python3
"""National sweep lists (full search, source A): every place in the US Overture extract with a website whose category is likely
to pour or sell mezcal, or whose name says mezcal, agave, maguey, Oaxaca, cantina, mezcalería or taquería, and that no earlier
sweep has read. Chains (4 or more places with the same name) are skipped here. Writes one bar job list and one store list per state.
Usage: python3 -I scripts/venues/national_jobs.py out_dir places.csv [places.csv ...]"""
import csv, glob, json, os, re, sys, collections
from urllib.parse import urlparse

out_dir, files = sys.argv[1], sys.argv[2:]
# General bars, pubs and sit-down restaurants were swept in the thin cities (passes 2 and 3) and yielded almost nothing,
# so the national list keeps the categories that did.
BAR = {"cocktail_bar", "lounge", "speakeasy", "tapas_bar", "hotel_bar", "rooftop_bar", "wine_bar", "whiskey_bar", "tiki_bar"}
FOOD = {"mexican_restaurant", "latin_american_restaurant", "oaxacan_restaurant", "taco_restaurant", "texmex_restaurant",
        "spanish_restaurant", "peruvian_restaurant", "salvadoran_restaurant", "southwestern_restaurant", "new_mexican_restaurant",
        "guatemalan_restaurant", "colombian_restaurant", "boutique_hotel"}
NAME = re.compile(r"\b(mezcal|mezcaler[ií]a|agave|maguey|oaxac|cantina|taquer[ií]a|tequila|agaver[ií]a)", re.I)
STORE = re.compile(r"(liquor|wine_store|wine_shop|spirits|beverage_store|bottle_shop|alcohol)", re.I)
SKIPCAT = re.compile(r"(supplier|wholesale|distribut|manufactur|distillery|brewery|winery)", re.I)
BAD = re.compile(r"(facebook|instagram|yelp|doordash|ubereats|grubhub|linktr|toasttab|square\.site|drizly|instacart|totalwine|bevmo|"
                 r"binnys|business\.site|hub\.biz|placeweb\.site|negocio\.site|dinehere|chamberofcommerce|groupon|ezcater|"
                 r"maps\.app|google\.|yahoo\.|gmail\.)", re.I)

def host_of(w):
    try:
        u = urlparse(w if w.startswith("http") else "https://" + w)
        return u.netloc.lower().removeprefix("www."), u.netloc
    except ValueError:
        return None, None

seen = set(json.load(open(".cache/venues/city/done_hosts.json"))) if os.path.exists(".cache/venues/city/done_hosts.json") else set()
for f in glob.glob(".cache/venues/city/jobs_*.json") + glob.glob(".cache/venues/national/jobs_*.json"):
    for j in json.load(open(f)):
        seen.add(host_of(j["website"])[0])
for f in glob.glob(".cache/venues/city/stores_*.json") + glob.glob(".cache/venues/national/stores_*.json"):
    for s in json.load(open(f)):
        seen.add(s["host"])
for d in glob.glob(".cache/venues/cc*/cc_verified.json"):
    for r in json.load(open(d)):
        seen.add(r["domain"])

key = lambda n: re.sub(r"[^a-z ]", "", (n or "").lower()).strip()
counts = collections.Counter()
rows = []
def wanted(r):
    cat = r["category"] or ""
    return (bool(STORE.search(cat)) and not SKIPCAT.search(cat)) or cat in BAR or cat in FOOD or bool(NAME.search(r["name"] or ""))
# Keep only candidate rows in memory (the full US extract is millions of places); every name still counts toward chains.
for f in files:
    for r in csv.DictReader(open(f, encoding="utf-8")):
        counts[key(r["name"])] += 1
        if r["website"] and wanted(r):
            rows.append(r)

jobs, stores, taken = collections.defaultdict(list), collections.defaultdict(list), set()
for r in rows:
    cat = r["category"] or ""
    if BAD.search(r["website"]) or counts[key(r["name"])] >= 4 or not r["region"]:
        continue
    is_store = bool(STORE.search(cat)) and not SKIPCAT.search(cat)
    if not (is_store or cat in BAR or cat in FOOD or NAME.search(r["name"] or "")):
        continue
    host, netloc = host_of(r["website"])
    if not host or host in seen or host in taken:
        continue
    taken.add(host)
    st = r["region"]
    if is_store:
        stores[st].append({"host": host, "site": f"https://{netloc}", "name": r["name"], "locality": r["city"], "category": cat,
                           "place_id": r["id"], "state": st})
    else:
        jobs[st].append({"group": f"national {st}", "state": st, "type": "bar" if cat in BAR else "restaurant", "name": r["name"],
                         "website": f"https://{netloc}", "city": r["city"], "category": cat, "lat": r["lat"], "lng": r["lng"], "place_id": r["id"]})
os.makedirs(out_dir, exist_ok=True)
for st, j in jobs.items():
    json.dump(j, open(os.path.join(out_dir, f"jobs_{st}.json"), "w"))
for st, s in stores.items():
    json.dump(s, open(os.path.join(out_dir, f"storejobs_{st}.json"), "w"))
print(f"bar jobs {sum(map(len, jobs.values()))}, stores {sum(map(len, stores.values()))}")
print(" ".join(f"{st}:{len(jobs[st])}/{len(stores[st])}" for st in sorted(set(jobs) | set(stores))))

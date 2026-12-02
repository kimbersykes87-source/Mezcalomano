#!/usr/bin/env python3
"""Full search, source C: resolve venues named in mezcal bar guides (names_raw.txt: Name|City|ST) to Overture places and websites,
then report what our sweeps already know about each one. Unswept sites become jobs; venues with no website are listed for a web search.
Usage: python3 -I scripts/venues/editorial_resolve.py names_raw.txt out_dir places.csv [places.csv ...]"""
import csv, glob, json, math, os, re, sys, unicodedata, collections
from urllib.parse import urlparse

names_file, out_dir, files = sys.argv[1], sys.argv[2], sys.argv[3:]
NYC = {"new york", "brooklyn", "bronx", "queens", "astoria", "long island city"}

def fold(s):
    s = unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9 ]", " ", s)
STOP = {"the", "bar", "and", "y", "de", "la", "el", "los", "las", "restaurant", "kitchen", "cocina", "mezcaleria", "cantina", "lounge", "&"}
def toks(s): return {t for t in fold(s).split() if t not in STOP}
def score(a, b):
    ta, tb = toks(a), toks(b)
    if not ta or not tb: return 0
    if fold(a).strip() == fold(b).strip(): return 1.0
    return len(ta & tb) / len(ta | tb) if (ta <= tb or tb <= ta) else len(ta & tb) / len(ta | tb) * 0.8
def host_of(w):
    try: return urlparse(w if w.startswith("http") else "https://" + w).netloc.lower().removeprefix("www.")
    except ValueError: return None

places = collections.defaultdict(list)
for f in files:
    for r in csv.DictReader(open(f, encoding="utf-8")):
        places[r["region"]].append(r)
centre = {}
for st, rows in places.items():
    by = collections.defaultdict(list)
    for r in rows:
        if r["lat"]: by[fold(r["city"]).strip()].append((float(r["lat"]), float(r["lng"])))
    for c, pts in by.items(): centre[(st, c)] = (sorted(p[0] for p in pts)[len(pts) // 2], sorted(p[1] for p in pts)[len(pts) // 2])
def km(a, b):
    x, y = math.radians(b[0] - a[0]), math.radians(b[1] - a[1])
    return 6371 * 2 * math.asin(math.sqrt(math.sin(x / 2) ** 2 + math.cos(math.radians(a[0])) * math.cos(math.radians(b[0])) * math.sin(y / 2) ** 2))

known = {}  # host -> what the sweeps found
for f in glob.glob(".cache/venues/city/run_*_reanalysed.json") + glob.glob(".cache/venues/national/run_*_reanalysed.json"):
    for v in json.load(open(f)):
        h = host_of(v["website"])
        k = {"readable": v.get("readable"), "mezcal_seen": v.get("mezcal_seen"), "counted": v.get("counted") or [], "qualifies": v.get("qualifies")}
        if h not in known or len(k["counted"]) > len(known[h]["counted"]): known[h] = k

out, jobs, unresolved = [], [], []
for line in open(names_file, encoding="utf-8"):
    if "|" not in line or line.startswith("#"): continue
    name, city, st = [x.strip() for x in line.split("|")]
    c = centre.get((st, fold(city).strip())) or (centre.get((st, "new york")) if fold(city).strip() in NYC else None)
    best = None
    for r in places.get(st, []):
        s = score(name, r["name"])
        if s < 0.5: continue
        d = km(c, (float(r["lat"]), float(r["lng"]))) if c and r["lat"] else 0
        if d > 40: continue
        rank = (s, bool(r["website"]), -d)
        if not best or rank > best[0]: best = (rank, r)
    if not best:
        unresolved.append({"name": name, "city": city, "state": st}); out.append({"name": name, "city": city, "state": st, "status": "not_in_overture"}); continue
    r = best[1]; h = host_of(r["website"]) if r["website"] else None
    row = {"name": name, "city": city, "state": st, "overture_name": r["name"], "host": h or ""}
    if not h:
        row["status"] = "no_website"; unresolved.append({"name": name, "city": city, "state": st})
    elif h in known:
        k = known[h]
        row["status"] = "verified" if k["qualifies"] else "one_species" if k["counted"] else "mezcal_no_species" if k["mezcal_seen"] else "readable_no_mezcal" if k["readable"] else "unreadable"
        row["species"] = " ".join(k["counted"])
    else:
        row["status"] = "new_job"
        jobs.append({"group": "editorial", "state": st, "type": "bar", "name": r["name"], "website": f"https://{urlparse(r['website'] if r['website'].startswith('http') else 'https://' + r['website']).netloc}",
                     "city": r["city"], "category": r["category"], "lat": r["lat"], "lng": r["lng"], "place_id": r["id"]})
    out.append(row)
os.makedirs(out_dir, exist_ok=True)
with open(os.path.join(out_dir, "editorial_resolved.csv"), "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=["name", "city", "state", "overture_name", "host", "status", "species"]); w.writeheader(); w.writerows(out)
json.dump(jobs, open(os.path.join(out_dir, "jobs_editorial.json"), "w"))
json.dump(unresolved, open(os.path.join(out_dir, "unresolved.json"), "w"))
print(collections.Counter(o["status"] for o in out))

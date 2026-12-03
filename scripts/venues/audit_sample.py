#!/usr/bin/env python3
"""Full search accuracy audit: draw N random counted claims per source from the saved claims files, for a human or Claude to
mark right or wrong. Sources: city (first pass), deep, wide, cand (replacement candidates), nat (national), editorial.
Writes audit_<date>.csv with an empty 'verdict' column (ok, wrong, unsure) and a 'why' column.
Usage: python3 -I scripts/venues/audit_sample.py out.csv [N] [seed]"""
import csv, glob, random, re, sys, collections

out = sys.argv[1]
N = int(sys.argv[2]) if len(sys.argv) > 2 else 100
def source(f):
    m = re.match(r".*run_(deep|wide|cand|nat|editorial|bars)_", f)
    return m.group(1) if m else "city"
by = collections.defaultdict(list)
for f in glob.glob(".cache/venues/city/run_*_claims.csv"):
    s = source(f)
    for r in csv.DictReader(open(f, encoding="utf-8")):
        if r["counts"].lower() in ("true", "yes", "1"):
            by[s].append({"source": s, "state": r["state"], "city": r["city"], "species": r["species"], "line": r["evidence_line"].replace("\n", " ")[:220],
                          "url": r["source_url"], "venue_ref": r["venue_ref"]})
random.seed(int(sys.argv[3]) if len(sys.argv) > 3 else 20261130)
rows = []
for s, claims in sorted(by.items()):
    rows += random.sample(claims, min(N, len(claims)))
with open(out, "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=["source", "state", "city", "species", "line", "url", "venue_ref", "verdict", "why"]); w.writeheader(); w.writerows(rows)
print({s: len(c) for s, c in by.items()}, "sampled", len(rows))

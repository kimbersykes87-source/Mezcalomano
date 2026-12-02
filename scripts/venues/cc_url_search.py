#!/usr/bin/env python3
"""Common Crawl URL search (venues research). Reads only the public columnar URL index of one crawl
(data.commoncrawl.org, no requests to any venue) and keeps page addresses that name an agave species or a
mezcal menu. Results are leads only: every hit still goes through the live reader and the v3 checks.
Usage: python3 -I scripts/venues/cc_url_search.py files.txt worker_index worker_count out_dir"""
import sys, time, duckdb, os, subprocess

files_txt, wi, wn, out_dir = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
files = [l.strip() for l in open(files_txt) if l.strip()][wi::wn]
# Distinctive species words count on their own; ambiguous ones (papalote, jabali, cenizo, coyote) need
# mezcal, maguey or agave in the same address. Word edges stop "autobalance" matching tobala.
DISTINCT = r"(^|[^a-z])(tobala|tepextate|tepeztate|madre-?cui(x|sh)e|cuishe|cuixe|arroque(n|ñ|%c3%b1)o|tobaziche|tobasiche|bicuishe|cupreata|sierra-negra|pulquero|salmiana|lamparillo|masparillo|tepemete|karwinskii|marmorata|potatorum)([^a-z]|$)"
AMBIG = r"(^|[^a-z])(papalote|jabali|cenizo|coyote|mexicano|barril|espadilla|castilla|lechuguilla)([^a-z]|$)"
MEZ = r"(mezcal|maguey|agave)"
MENU = r"(menu|drink|bar|cocktail|spirit|\.pdf)"
con = duckdb.connect()
con.execute("INSTALL httpfs; LOAD httpfs; SET threads=1; SET memory_limit='500MB'; SET preserve_insertion_order=false; SET http_retries=10; SET http_retry_wait_ms=2000;")
os.makedirs(out_dir, exist_ok=True)
out = os.path.join(out_dir, f"hits_{wi}.csv")
done = set()
if os.path.exists(out + ".done"):
    done = set(open(out + ".done").read().split())
for f in files:
    if f in done:
        continue
    url = "https://data.commoncrawl.org/" + f
    # Whole-file download first (2 Dec: remote range reads kept failing with partial transfers under throttling;
    # a resumable curl of the ~600 MB file is fast and reliable), then the query runs on the local copy.
    local = os.path.join(os.environ.get("CC_TMP", "/tmp/cc_dl"), f"w{wi}.parquet")
    os.makedirs(os.path.dirname(local), exist_ok=True)
    if os.path.exists(local):
        os.remove(local)
    got = False
    for attempt in range(8):
        r = subprocess.run(["curl", "-s", "-f", "-C", "-", "-m", "900", "-o", local, url])
        if r.returncode == 0:
            got = True
            break
        print(f"download retry {attempt + 1} {f}: curl {r.returncode}", flush=True)
        time.sleep(10 * (attempt + 1))
    if not got:
        print(f"FAILED {f}", flush=True)
        continue
    url = local
    q = f"""
      select url, url_host_name, url_host_registered_domain, content_mime_type, fetch_status,
             warc_filename, warc_record_offset, warc_record_length,
             case when regexp_matches(lower(url_path), '{DISTINCT}') then 'species'
                  when regexp_matches(lower(url_path), '{AMBIG}') and regexp_matches(lower(url_path), '{MEZ}') then 'species'
                  else 'mezcal_menu' end as kind
      from read_parquet('{url}')
      where fetch_status = 200 and (
            regexp_matches(lower(url_path), '{DISTINCT}')
         or (regexp_matches(lower(url_path), '{AMBIG}') and regexp_matches(lower(url_path), '{MEZ}'))
         or (regexp_matches(lower(url_path), 'mezcal') and regexp_matches(lower(url_path), '{MENU}')))
    """
    ok = False
    for attempt in range(5):
        try:
            con.execute(f"COPY ({q}) TO '{out}.part' (HEADER, DELIMITER ',')")
            with open(out, "a") as o, open(out + ".part") as p:
                lines = p.read().splitlines()
                o.write("\n".join(lines[1:] if os.path.exists(out) and os.path.getsize(out) > 0 else lines) + ("\n" if lines else ""))
            ok = True
            break
        except Exception as e:
            print(f"retry {attempt + 1} {f}: {str(e)[:120]}", flush=True)
            time.sleep(15 * (attempt + 1))
    # Only a file that was actually read counts as done; a failure is logged and retried on the next run.
    if os.path.exists(local):
        os.remove(local)
    if ok:
        with open(out + ".done", "a") as d:
            d.write(f + "\n")
    else:
        print(f"FAILED {f}", flush=True)

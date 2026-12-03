#!/bin/bash
# cc_crawls.sh WORKERS CRAWL...: Common Crawl URL index search (data.commoncrawl.org only), resumable per index file.
# Writes .cache/venues/cc_<crawl>/hits_*.csv. Run alone or beside sweeps; never beside a DuckDB Overture job.
cd "$(dirname "$0")/../../.."
W=$1; shift
for c in "$@"; do
  d=.cache/venues/cc_${c//-/_}; mkdir -p $d
  [ -s $d/files.txt ] || curl -s -m 60 https://data.commoncrawl.org/crawl-data/CC-MAIN-$c/cc-index-table.paths.gz | gunzip | grep "subset=warc" > $d/files.txt
  [ -f $d/DONE ] && continue
  for ((w=0; w<W; w++)); do python3 -I scripts/venues/cc_url_search.py $d/files.txt $w $W $d > $d/w$w.log 2>&1 & done; wait
  n=$(cat $d/hits_*.csv.done 2>/dev/null | wc -l); [ "$(sort -u $d/hits_*.csv.done | wc -l)" -ge "$(wc -l < $d/files.txt)" ] && touch $d/DONE
  echo "crawl $c index files done $n of $(wc -l < $d/files.txt)"
done
echo CCALL

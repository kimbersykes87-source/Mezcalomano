#!/bin/bash
# deep.sh LIST_FILE: radius job lists (30 km, general bars included) for the cities in LIST_FILE, after the national
# lists exist so only unswept sites are added; then sweeps them (3 streams) and reads the new stores.
cd "$(dirname "$0")/../../.."
export AITC_FILE=${AITC_FILE:-.cache/aitc_combined.json}
P=.cache/venues/places/places_all.csv; C=.cache/venues/city
slug() { s=${1// /_}; echo ${s//./}; }
while read -r c; do s=$(slug "$c"); [ -f $C/jobs_deep_$s.json ] || python3 -I scripts/venues/deep_jobs.py $P "$c" $C/jobs_deep_$s.json $C/storejobs_deep_$s.json 30; done < "$1"
mapfile -t L < "$1"
run() { for c in "$@"; do s=$(slug "$c"); [ -f "$C/run_deep_${s}_reanalysed.json" ] && continue; bash scripts/venues/run/sweep.sh "deep_$s"; done; }
A=(); B=(); D=(); i=0
for c in "${L[@]}"; do case $((i%3)) in 0) A+=("$c");; 1) B+=("$c");; 2) D+=("$c");; esac; i=$((i+1)); done
run "${A[@]}" > $C/deep_A.log 2>&1 & run "${B[@]}" > $C/deep_B.log 2>&1 & run "${D[@]}" > $C/deep_C.log 2>&1 &
for c in "${L[@]}"; do s=$(slug "$c"); [ -f "$C/stores_$(echo "$c" | sed 's/[^A-Za-z]\+/_/g')_deep.json" ] && continue
  STORES_JSON=$C/storejobs_deep_$s.json NODE_USE_ENV_PROXY=1 timeout 3000 node --no-warnings scripts/venues/city_stores.mjs $P "$c" 2>&1 | tail -1; done > $C/deep_stores.log
wait; echo ALLDONE

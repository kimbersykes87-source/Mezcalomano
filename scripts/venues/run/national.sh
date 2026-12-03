#!/bin/bash
# national.sh: bar and restaurant sweeps for every state (4 streams, largest first) and store reads (4 streams,
# from both ends of the list with lock files). Resumable: finished states are skipped.
cd "$(dirname "$0")/../../.."
N=.cache/venues/national; C=.cache/venues/city; L=/tmp/venue_locks; mkdir -p $L
mapfile -t S < <(for f in $N/jobs_*.json; do st=$(basename $f .json | sed 's/jobs_//'); echo "$(python3 -c "import json;print(len(json.load(open('$f'))))") $st"; done | sort -rn | awk '{print $2}')
bars() { for st in "$@"; do [ -f "$C/run_nat_${st}_reanalysed.json" ] && continue; bash scripts/venues/run/sweep.sh "nat_$st"; done; }
store() { st=$1; [ -f "$C/stores_nat_${st}_deep.json" ] && return; mkdir "$L/$st" 2>/dev/null || return
  NATIONAL=$st STORE_CONC=12 STORES_JSON=$N/storejobs_$st.json NODE_USE_ENV_PROXY=1 timeout 9000 node --no-warnings scripts/venues/city_stores.mjs x x 2>&1 | tail -1; }
A=(); B=(); Cc=(); D=(); i=0
for st in "${S[@]}"; do case $((i%4)) in 0) A+=($st);; 1) B+=($st);; 2) Cc+=($st);; 3) D+=($st);; esac; i=$((i+1)); done
bars "${A[@]}" > $N/bars_A.log 2>&1 &
bars "${B[@]}" > $N/bars_B.log 2>&1 &
bars "${Cc[@]}" > $N/bars_C.log 2>&1 &
bars "${D[@]}" > $N/bars_D.log 2>&1 &
R=(); for ((k=${#S[@]}-1;k>=0;k--)); do R+=(${S[$k]}); done
(for st in "${S[@]}"; do store $st; done) > $N/stores_1.log 2>&1 &
(for st in "${S[@]}"; do store $st; done) > $N/stores_2.log 2>&1 &
(for st in "${R[@]}"; do store $st; done) > $N/stores_3.log 2>&1 &
(for st in "${R[@]}"; do store $st; done) > $N/stores_4.log 2>&1 &
wait; echo ALLDONE

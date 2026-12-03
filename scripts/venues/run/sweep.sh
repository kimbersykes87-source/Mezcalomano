#!/bin/bash
# sweep.sh NAME: read the menus for .cache/venues/city/jobs_NAME.json (bar_rerun, 25 at a time, polite per host),
# then re-analyse offline into run_NAME_reanalysed.json and run_NAME_claims.csv. Resumable by file.
set -u
cd "$(dirname "$0")/../../.."
n=$1; d=.cache/venues/city
[ -f "$d/jobs_$n.json" ] || { echo "no jobs $n"; exit 0; }
[ -f "$d/run_$n.json" ] || JOBS_FILE=$d/jobs_$n.json OUT_FILE=$d/run_$n.json NODE_USE_ENV_PROXY=1 node --no-warnings scripts/venues/bar_rerun.mjs none 25 > $d/log_$n.txt 2>&1
node --no-warnings scripts/venues/bar_reanalyze.mjs $d/run_$n.json > /dev/null 2>&1 && echo "DONE $n"

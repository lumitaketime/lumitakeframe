#!/usr/bin/env bash
# Renders every section of every room (or the rooms named) and bakes them into public/walls.
# Sections already rendered are skipped; delete tools/wallrender/out/ROOM/SEC to render one again.
#   tools/wallrender/render-all.sh [room ...]      env: BLENDER, RES (2560), SPP (64)
set -euo pipefail
cd "$(dirname "$0")"
BLENDER=${BLENDER:-blender}
RES=${RES:-2560}
SPP=${SPP:-64}
ROOMS=("$@")
[ ${#ROOMS[@]} -gt 0 ] || ROOMS=(home gallery wall museum)
[ -f .cache/textures/plank_flooring_02/info.json ] || python3 fetch.py
for room in "${ROOMS[@]}"; do
  for sec in $(python3 -c "from rooms import ROOMS; print(' '.join(s['id'] for s in ROOMS['$room']['sections']))"); do
    out=out/$room/$sec
    if [ -f "$out/meta.json" ] && [ -f "$out/k.npy" ]; then echo "have $room $sec"; continue; fi
    start=$(date +%s)
    "$BLENDER" -b --factory-startup -P scene.py -- --room "$room" --section "$sec" --out "$out" --res "$RES" --spp "$SPP" > "out/$room-$sec.log" 2>&1 \
      || { echo "FAILED $room $sec (see out/$room-$sec.log)"; exit 1; }
    echo "rendered $room $sec in $(( $(date +%s) - start ))s"
  done
  python3 bake.py "$room"
done

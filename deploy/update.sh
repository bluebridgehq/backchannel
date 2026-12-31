#!/usr/bin/env bash
# Ships the latest commit to the Sprites made by deploy/sprites.sh and restarts the app.
# Owner links, settings, grants, connectors and each assistant's saved data stay as they are.
#
#   ORG=my-org deploy/update.sh          # print only
#   ORG=my-org deploy/update.sh --run    # do it
#   SEED=yes or SEED=force               also give each assistant the demo rules again (force resets
#                                        rules the owner changed, which helps before recording a demo)
set -euo pipefail

ORG="${ORG:?set ORG to your Fly org}"
PEOPLE=(${PEOPLE:-ada bola chidi})
RUN=0
[[ "${1:-}" == "--run" ]] && RUN=1

do_() {
  printf '%s\n' "$*"
  if [[ $RUN == 1 ]]; then eval "$@"; fi
}

cd "$(dirname "$0")/.."
if [[ -n $(git status --porcelain --untracked-files=no) ]]; then
  echo "# Note: you have uncommitted changes. Only the last commit ($(git rev-parse --short HEAD)) is shipped."
fi

do_ "git archive --format=tar.gz -o /tmp/backchannel.tar.gz HEAD"
for p in "${PEOPLE[@]}"; do
  do_ "fly sprites file push -o $ORG -s $p /tmp/backchannel.tar.gz /tmp/backchannel.tar.gz"
  do_ "fly sprites exec -o $ORG -s $p -- sh -lc 'rm -rf /home/sprite/app.new && mkdir -p /home/sprite/app.new && tar -xzf /tmp/backchannel.tar.gz -C /home/sprite/app.new && rm -rf /home/sprite/app && mv /home/sprite/app.new /home/sprite/app'"
  do_ "fly sprites services restart -o $ORG $p http"
  do_ "fly sprites services restart -o $ORG $p peer"
  if [[ -n ${SEED:-} && $SEED != no ]]; then
    key=$(grep -s "^$p=" deploy/.owner-keys | cut -d= -f2 || true)
    [[ -z $key ]] && { echo "# no owner key for $p in deploy/.owner-keys, skipping its demo rules"; continue; }
    force=""; [[ $SEED == force ]] && force=" --force"
    do_ "fly sprites exec -o $ORG -s $p -- sh -lc 'cd /home/sprite/app && node --experimental-strip-types scripts/seed-demo.ts $p http://localhost:8080 $key$force'"
  fi
done
echo "# Updated to $(git rev-parse --short HEAD)."

#!/usr/bin/env bash
# Sets up Backchannel on Fly.io Sprites 2. Prints every command first; pass --run to execute.
#
#   ORG=my-org deploy/sprites.sh          # print only
#   ORG=my-org deploy/sprites.sh --run    # do it (needs flyctl 0.5.34+ and `fly auth login`)
#
# Before running, create these connections in the Fly dashboard (keys never pass through here)
# and export their ids:
#   CONN_LLM        the model: a Custom API connection to any OpenAI compatible chat endpoint
#                   (its base URL, your key, header auth "Bearer"). Set LLM_MODEL, and LLM_PATH if
#                   its chat path is not /v1/chat/completions.
#                   LLM_FALLBACK names a second OpenRouter model tried when the first is busy, and
#                   LLM_REASONING=low turns a thinking model's thinking down so its reply is not cut off.
#   CONN_LLM_BACKUP optional second model, used when the first one errors, is slow or gives an empty
#                   reply. Same kind of connection. Set LLM_BACKUP_MODEL, and LLM_BACKUP_PATH,
#                   LLM_BACKUP_FALLBACK and LLM_BACKUP_REASONING if needed. A free OpenRouter backup:
#                   base URL https://openrouter.ai, LLM_BACKUP_PATH=/api/v1/chat/completions
#                   LLM_BACKUP_MODEL=nvidia/nemotron-3.5-super-vl:free LLM_BACKUP_FALLBACK=z-ai/glm-5.3:free
#                   LLM_BACKUP_REASONING=low
#   CONN_PINECONE, CONN_DEEPGRAM                     optional
#   CONN_BOX_ada, CONN_BOX_bola, CONN_BOX_chidi      optional, one Box connection per person (deploy/box has
#                                                    a demo payslip.txt for each person's folder)
#   BOX_FOLDER_ada, BOX_FOLDER_bola, BOX_FOLDER_chidi, BOX_FOLDER_SHARED   Box folder ids
#   DEMO            on (default) shows the shared demo button on the first person's board, off hides it
#   SEED            yes (default) gives each assistant the demo rules unless its owner set some,
#                   force resets them to the demo rules, no leaves the vaults empty
#
# Audits: a Sprite cannot fork another one from inside (the connector gateway will not reach the
# Sprites API), so the audited Sprite restores itself to its sealed checkpoint with sprite-env,
# answers the audit, then restores back.
set -euo pipefail


ORG="${ORG:?set ORG to your Fly org}"
PEOPLE=(${PEOPLE:-ada bola chidi})
RUN=0
[[ "${1:-}" == "--run" ]] && RUN=1
# Owner keys are kept here (never committed) so a second run keeps everyone's private link.
KEYS=deploy/.owner-keys

say() { printf '\n# %s\n' "$*"; }
do_() {
  printf '%s\n' "$*"
  if [[ $RUN == 1 ]]; then eval "$@"; fi
}

cd "$(dirname "$0")/.."
people_csv=$(IFS=,; echo "${PEOPLE[*]}")

say "0. Pack the app (the Sprites get a tarball instead of a clone)"
do_ "git archive --format=tar.gz -o /tmp/backchannel.tar.gz HEAD"

say "1. One Sprite per person, named exactly after them (an agent whose hostname differs from its name acts as an audit copy)"
for p in "${PEOPLE[@]}"; do
  do_ "fly sprites info -o $ORG $p >/dev/null 2>&1 || fly sprites create -o $ORG $p --label backchannel --label person-$p --skip-console"
done

say "2. Install the app, check Node, and register the two services"
# Each assistant signs what it sends to the others, so none can post in another's name.
PEER_KEYS=deploy/.peer-keys
[[ $RUN == 1 ]] && node --experimental-strip-types scripts/peer-keys.ts "$PEER_KEYS" "${PEOPLE[@]}"
pubs=$(node --experimental-strip-types scripts/peer-keys.ts "$PEER_KEYS" --pubs 2>/dev/null || true)
for p in "${PEOPLE[@]}"; do
  key=$(grep -s "^$p=" "$KEYS" | cut -d= -f2 || true)
  if [[ -z $key ]]; then
    key=$(openssl rand -hex 12)
    [[ $RUN == 1 ]] && echo "$p=$key" >>"$KEYS" && chmod 600 "$KEYS"
  fi
  echo "#   owner link for $p: https://<$p url>/owner?key=$key   (keep it private)"
  box_conn="CONN_BOX_$p"; box_folder="BOX_FOLDER_$p"
  envs="--env BC_PLATFORM=sprites --env BC_NAME=$p --env BC_PEOPLE=$people_csv --env BC_OWNER_KEY=$key --env BC_ROLES=\${ROLES:-ada:Nurse,bola:Designer,chidi:PhD_student}"
  envs+=" --env BC_CONN_LLM=\${CONN_LLM:?} --env BC_LLM_PROVIDER=\${LLM_PROVIDER:-custom_api} --env BC_LLM_PATH=\${LLM_PATH:-/v1/chat/completions} --env BC_LLM_MODEL=\${LLM_MODEL:?} --env BC_LLM_FALLBACK=\${LLM_FALLBACK:-} --env BC_LLM_REASONING=\${LLM_REASONING:-}"
  envs+=" --env BC_CONN_LLM_BACKUP=\${CONN_LLM_BACKUP:-} --env BC_LLM_BACKUP_PROVIDER=\${LLM_BACKUP_PROVIDER:-custom_api} --env BC_LLM_BACKUP_PATH=\${LLM_BACKUP_PATH:-/v1/chat/completions} --env BC_LLM_BACKUP_MODEL=\${LLM_BACKUP_MODEL:-} --env BC_LLM_BACKUP_FALLBACK=\${LLM_BACKUP_FALLBACK:-} --env BC_LLM_BACKUP_REASONING=\${LLM_BACKUP_REASONING:-}"
  envs+=" --env BC_CONN_PINECONE=\${CONN_PINECONE:-} --env BC_CONN_DEEPGRAM=\${CONN_DEEPGRAM:-}"
  envs+=" --env BC_CONN_BOX=\${$box_conn:-} --env BC_BOX_PRIVATE=\${$box_folder:-} --env BC_BOX_SHARED=\${BOX_FOLDER_SHARED:-}"
  envs+=" --env BC_DATA=/home/sprite/data/$p --env BC_PORT=8080 --env BC_PEER_PORT=8081 --env BC_PEER_INNER=9081 --env BC_DEMO=\${DEMO:-on}"
  secret=$(node --experimental-strip-types scripts/peer-keys.ts "$PEER_KEYS" --secret "$p" 2>/dev/null || true)
  [[ -n $secret ]] && envs+=" --env BC_PEER_SECRET=$secret --env BC_PEER_PUBS=$pubs"
  # One assistant watches the shared folder for idea files, so two never start the same idea.
  if [[ $p == "${PEOPLE[0]}" ]]; then envs+=" --env BC_WATCH_BOX=1"; fi
  if [[ $p == chidi ]]; then envs+=" --env BC_ATTACK_TARGET=ada --env BC_ATTACK_BOX_CONN=\${CONN_BOX_ada:-} --env BC_ATTACK_BOX_FOLDER=\${BOX_FOLDER_ada:-}"; fi
  do_ "fly sprites file push -o $ORG -s $p /tmp/backchannel.tar.gz /tmp/backchannel.tar.gz"
  do_ "fly sprites exec -o $ORG -s $p -- sh -lc 'mkdir -p /home/sprite/app && tar -xzf /tmp/backchannel.tar.gz -C /home/sprite/app && node --version'"
  do_ "fly sprites services register -o $ORG $p http --port 8080 --protocol http --restart always --cwd /home/sprite/app $envs -- node --experimental-strip-types src/agent/server.ts"
  do_ "fly sprites services register -o $ORG $p peer --port 8081 --protocol http --restart always --cwd /home/sprite/app --env BC_PEER_PORT=8081 --env BC_PEER_INNER=9081 -- node --experimental-strip-types src/agent/relay.ts"
  do_ "fly sprites config update -o $ORG $p --url-auth public"
  # The vault starts empty. Give it the demo group's rules for all three decisions (kept if already set;
  # SEED=force resets them, SEED=no skips this).
  if [[ ${SEED:-yes} != no ]]; then
    force=""; [[ ${SEED:-} == force ]] && force=" --force"
    do_ "fly sprites exec -o $ORG -s $p -- sh -lc 'cd /home/sprite/app && node --experimental-strip-types scripts/seed-demo.ts $p http://localhost:8080 $key$force'"
  fi
done

say "3. Grants: agents may reach each other's peer service, nothing else (no grant for http or sprite.exec)"
do_ "fly sprites grants create -o $ORG bc-peer --service peer --source-label backchannel --target-label backchannel 2>/dev/null || echo '#   grant already there'"

say "4. Egress: deny everything; the connector gateway is internal, so it keeps working"
for p in "${PEOPLE[@]}"; do
  do_ "echo '{\"rules\":[{\"domain\":\"*\",\"action\":\"deny\"}]}' | fly sprites network-policy set -o $ORG -s $p --file - --yes"
done

say "5. Connector access (set in the dashboard when you add each connection)"
cat <<TXT
#   Each Box connection: Sprite access label person-<name>, so only that person's Sprite can use it.
#   Use one Box account per person, so a connection can only ever see its own owner's files.
#   The model, Pinecone and Deepgram connections: label backchannel (all three Sprites).
TXT

say "6. A daily wake so scheduled plans start while the Sprites sleep"
for p in "${PEOPLE[@]}"; do
  do_ "fly sprites automations create -o $ORG $p daily-wake --cron '0 9 * * *' --timezone Africa/Lagos --wake 2>/dev/null || echo '#   daily wake already there'"
done

say "Later code changes: commit them, then run deploy/update.sh (keeps the links and settings)"
say "Done. Open https://<ada url>/window to watch, and each owner link to talk to your own agent."

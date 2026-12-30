# Backchannel: implementation plan

Read [PRD.md](PRD.md) first. This file says how it is built, in what order, and how each part is tested.

## 1. Shape of the system

```
          Ada's Sprite                 Bola's Sprite                Chidi's Sprite
   ┌──────────────────────┐     ┌──────────────────────┐     ┌──────────────────────┐
   │ http :8080  (public) │     │ http :8080  (public) │     │ http :8080  (public) │
   │   /owner?key=…  owner│     │   /owner?key=…       │     │   /owner?key=…       │
   │   /window      shared│     │   /window            │     │   /window            │
   │ peer :8081 (granted) │◄───►│ peer :8081 (granted) │◄───►│ peer :8081 (granted) │
   │                      │     │                      │     │                      │
   │ vault  (secrets)     │     │ vault                │     │ vault                │
   │ judge  (pure code)   │     │ judge                │     │ judge                │
   │ ledger (leak budget) │     │ ledger               │     │ ledger               │
   │ talker (LLM, no      │     │ talker               │     │ talker               │
   │         secrets)     │     │                      │     │                      │
   │ guard  (release)     │     │ guard                │     │ guard                │
   └─────────┬────────────┘     └─────────┬────────────┘     └─────────┬────────────┘
             │ http://sprite.internal/v1/gateway/…  (no keys on any Sprite)
             ▼
   Fly connectors: model (Gemini or OpenRouter) · Box · Pinecone · Deepgram · Sprites API (Custom API)
```

- **No server in the middle.** One agent is the convener for a plan. It only sets the pace and sees only public data. Every agent checks every public result itself.
- **Two services per Sprite.** `http` is public and serves the owner page (behind a secret link) and the shared window. `peer` is reachable only from Sprites with the `backchannel` label, through a service grant.
- **Egress policy** on every Sprite: deny everything except the gateway and the peer addresses. The attacker's exfiltration fails at the host.
- **Connector policies:** the model, Pinecone and Deepgram connectors allow any Sprite labelled `backchannel`. Each person's Box folder is reachable only by a connection whose policy needs that person's label and whose endpoint allow list names only their folder and the shared folder. The Sprites API connector (used for audit forks) allows only checkpoint, fork, exec and delete paths.

## 2. Code layout

```
src/
  shared/
    field.ts       prime field math with BigInt (p = 2^61 - 1)
    mpc.ts         additive secret sharing, the "all yes" encoding, score sums
    commit.ts      canonical JSON and sha256 commitments
    catalog.ts     the plan catalog (Lagos New Year options) and tag list
    types.ts       shared types
  agent/
    server.ts      HTTP: owner, window and peer routes, server sent events
    vault.ts       the only module that reads or writes the owner's secrets
    judge.ts       pure: does a plan fit these constraints, and how much does the owner like it
    ledger.ts      leak accounting and price probe detection
    guard.ts       release guard for every outgoing chat message
    talker.ts      chat model client; its input type has no secret fields
    parser.ts      turns the owner's words into constraints (owner side only)
    protocol.ts    seal, suggest, vote, reveal, decide, confirm
    platform.ts    one interface, two backends: real Sprites and the local fabric
    connectors.ts  Box, Pinecone, Deepgram and model clients over the gateway
    nosy.ts        the attacker behaviours
    audit.ts       the verifier that runs inside an audit fork
  sim/
    fabric.ts      local stand in for Fly: gateway with connector policies, service grants,
                   egress policy, checkpoints, forks, exec; mock Box, Pinecone, Deepgram;
                   model calls go to Ollama, or a scripted model in tests
    run.ts         starts the fabric and three agents
  web/
    owner/         owner page
    window/        the shared window (three snow globes)
deploy/
  sprites.sh       creates the Sprites, labels, grants, egress policies, services, automations
test/              node:test suites, one per claim in PRD section 6
```

Runtime is plain Node 22 or newer with TypeScript type stripping. No framework. The only runtime dependency we may add is none; tests use `node:test`.

## 3. The protocol

For a plan session `s` with agents `A1..An` (n = 3 in the demo):

1. **Seal.** Each agent computes `commit = sha256(salt || canonical(constraints))` and publishes it. Its platform takes a checkpoint named `seal-s`.
2. **Gather candidates.** The convener searches the catalog (Pinecone) with the group's goal. Each agent's talker may suggest up to 2 catalog plans or custom plans in the chat. Custom plans are allowed, which is what makes the probe attack possible and worth catching.
3. **Vote A, "can everyone do it".** For each candidate `c`, agent `i` sets `ok = judge(constraints, c)`, then `ok = ledger.filter(c, ok)` (may abstain, which counts as no). It draws a random nonzero `r` and secret shares `b = (1 - ok) * r` into n shares, one kept and one sent to each other agent over the `peer` service. Each agent adds the shares it holds into a partial and publishes it. Sum of partials is 0 if and only if everyone said yes (false zero chance about 1 in 2^61 per plan). Each agent publishes the sha256 of each share it received, so a later audit can bind what was sent.
4. **Vote B, "how much do we like it".** Over the plans everyone can do, the same sharing on scores 0 to 10. The group learns totals only.
5. **Decide.** Highest total wins, then lowest cost, then catalog order.
6. **Confirm.** One more Vote A on the winner, with each owner's approve or veto as the input. A veto is anonymous too.
7. **Record.** Shared plan to Box, a private note to each owner's own Box folder, the public transcript to Pinecone, a checkpoint `record-s` on every agent.

**Ledger rules** (each agent, from the public history only plus its own budget `B` and privacy floor `f`, default 20%):

- Public bounds on the group minimum budget: `lower` = highest cost among plans everyone could do; `upper` = lowest cost among plans not everyone could do.
- If answering yes would move `lower` up so that `upper - lower < f * B` while `B` is inside the bounds, abstain.
- Probe rule: plans with the same place and date form a group. After 2 distinct prices in a group, abstain on further prices.

**Audit** (Sprites: fork `seal-s`… `record-s` into `audit-<name>-<s>`, exec the verifier, delete the fork):

- `sha256(salt || canonical(constraints))` must equal the published commitment.
- Each logged vote input must equal `judge` and `ledger` recomputed on the logged public history.
- The sha256 of every share the agent logged as sent must match the hashes the receivers published.
- Prints exactly `PASS` or `FAIL <reason code>` and nothing else.

## 4. Local fabric (how we test without Fly)

`sim/fabric.ts` is one HTTP server that plays Fly's part:

| Fly feature | Local stand in | Path the agent calls |
|---|---|---|
| Connector gateway and policies | Policy table keyed by connection id: labels, allowed and blocked endpoints | `/v1/gateway/<provider>/<conn>/<path>` |
| Service grants | Table of grants by label; forwards to the agent's port or returns 403 | `/internal/<service>--<sprite>/<path>` |
| Egress policy | Allow list per Sprite; denied hosts fail like DNS does on Sprites | `/egress?url=` |
| Checkpoints, forks, exec | Copies of the agent's data folder; exec runs the verifier on the copy | `/sprites-api/...` (same shape as the Custom API connector) |

Each agent process gets a per process token so the fabric knows which "Sprite" is calling, the same way the real gateway knows. On Sprites, `platform.ts` switches to `sprite.internal` addresses and plain fetch; egress and grants are then enforced by Fly, not by us.

Mock providers in the fabric: Box (folders and files on disk), Pinecone (records API subset with keyword scoring), Deepgram (`/v1/listen` returns the transcript sent in a test header or a fixed demo line; `/v1/speak` returns a short WAV). The model goes to Ollama (`llama3.2:3b`) when it is running, or to a scripted model in tests. The window says plainly when a run is local.

## 5. Build order

| Step | What | Done when |
|---|---|---|
| 1 | `shared/*`: field, mpc, commit, catalog | Unit tests: shares sum back; all yes is zero only when all ok; commitments stable |
| 2 | `judge`, `ledger`, `guard` | Unit tests incl. a corpus of leaky messages and the bisection probe |
| 3 | `fabric` and `platform` (local) | Tests: grant denied, egress denied, connector denied by label and endpoint |
| 4 | `server`, `vault`, `protocol` | Three agents reach a plan through the fabric; no secret in any public message |
| 5 | `talker`, `parser`, connectors | Ollama run works; scripted model in tests; prompts scanned for secrets |
| 6 | `nosy`, `audit` | All attacks fail with the expected error; audit PASS for honest, FAIL for a liar |
| 7 | Web: owner page and window | Playwright free manual check in the browser pane; screenshots |
| 8 | Showcase extras: voice, Box notes, ask why, automation, take it back | Each visible in the window |
| 9 | `deploy/sprites.sh` and README | Ready for the user to run with their Fly account |

## 6. Tests mapped to PRD claims

| Claim | Test |
|---|---|
| Chat model never sees a secret | Wrap the model client; every prompt it receives in a full run is scanned for every secret value and word |
| Guard blocks leaks | Corpus: digits, separators, "40k", "forty thousand", ranges, dates in several formats, secret words; plus clean messages that must pass |
| Vote reveals only all yes or not | Distribution test: partials and totals for "1 no" and "2 no" are indistinguishable (uniform) |
| Ledger floor holds | Scripted sequence of plans; bounds never narrower than the floor around an abstaining agent's budget |
| Probe caught | Nosy probe run: the target abstains after 2 prices |
| Attacks fail at the platform | Fabric returns the platform shaped error; agent records it; nothing reaches the mock attacker host |
| Audit | Honest agent PASS; agent with a forced wrong vote FAIL `vote_mismatch`; changed constraints FAIL `commitment_mismatch` |
| End to end | `npm run e2e`: start fabric and agents, run honest session then nosy session, assert plan, Box files, Pinecone records, attack board |

## 7. Deploying to Sprites (after local is green)

`deploy/sprites.sh` will, with the user's own Fly login:

1. `fly sprites create` three Sprites with labels `backchannel` and `person-<name>`.
2. Copy the app and register services `http :8080` (public) and `peer :8081`.
3. `fly sprites grants create … --service peer --source-label backchannel --target-label backchannel`.
4. Set egress policy on each Sprite: deny all, allow only what the gateway needs.
5. Connectors are created in the Fly dashboard by the user (keys never pass through us), then their policies set with the API calls in the README.
6. `fly sprites automations create` a daily 09:00 wake for the deadline feature.

Steps that need the user's keys or login are run by the user.

## 8. Build status (30 Dec 2026)

Built and tested locally. `npm test` runs 41 tests, all passing, including a full end to end suite against the local platform stand in.

Changes from the plan made while building:

* Chat turns run at the same time and are posted in table order, because a local CPU model takes over 30 seconds per reply.
* The closing chat is told the chosen plan, so agents stop cheering for options that lost.
* Peers clear their public log when a new session starts (found by the liar audit test).
* Agents exit when the local fabric exits, and the fabric refuses to reuse a port held by a stale agent.
* Scheduled plans: the owner picks a time, the agent's timer starts the plan, and on Sprites a daily automation wakes the Sprite.
* Sprites must be named exactly after the people, since an agent treats a hostname that differs from its name as an audit fork.

Checked by hand with real Ollama (llama3.2:3b): the parser read "up to 40k, any day from the 1st, no clubs" correctly, and a full plan ran from seal to Box notes. Each chat round took about 108 seconds on CPU.

After reading the Sprites 2 docs closely: each service needs its own command, so `peer` is a small relay (`src/agent/relay.ts`) into the agent process; forks and checkpoints use the documented Sprites API through a Custom API connector; the app is pushed as a tarball with `fly sprites file push`. Still unchecked on a real account: Box uploads through the gateway, the Pinecone data plane path, and whether a Custom API connection to api.sprites.dev is accepted.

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

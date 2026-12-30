# Backchannel

Your agent keeps your secrets, even from your friends' agents.

Three friends want to plan New Year's Day in Lagos. Ada can spend 40,000 naira and does not want to say so. Bola cannot go out on New Year's Eve and does not want to explain why. Chidi just wants music. Each of them tells their own agent the truth, privately. The agents meet on a shared table, chat like friends, and agree on a plan that really fits everyone, without any agent learning anyone else's budget, dates or reasons.

Each agent lives on its own Fly.io Sprite. There is no central server.

## The rule it is built on

**The part that talks never knows. The part that knows never talks.**

Every agent has two halves:

* **The talker** writes the friendly chat. It is given only public things: the goal, the options, the chat so far and the vote totals. It has no way to read its owner's limits (`src/agent/talker.ts` cannot import the vault, and a test checks every prompt it ever builds).
* **The keeper** holds the owner's real limits and votes with them. It never writes chat. Its votes are split into random shares with the other agents, so only the total ever appears.

On top of that:

* **Secret votes.** "Can everyone do this plan?" is answered with additive secret sharing over a prime field. The total is zero only if everyone said yes, and a single no looks exactly like two. "How much would you like it?" scores are added up the same way.
* **A guard on every message.** Before any line is posted, a rule based check blocks numbers near the budget, secret words, and talk about dates or money. If it fires, the table only sees that the agent held something back.
* **A privacy floor.** If saying yes would let the others narrow down your budget too far, your agent steps back instead, and tells you why on your own page.
* **Price probe defence.** Offering the same trip at many prices to find where the answer flips gets nowhere: each agent answers for at most two prices of the same trip and day.
* **Sealed, auditable votes.** At the start every agent publishes a commitment to its instructions and takes a checkpoint. Afterwards anyone can ask for an audit: their agent forks the other agent's sealed checkpoint, the copy replays every vote against its own sealed instructions, and it answers only PASS or FAIL. The copy is then deleted. A fork refuses everything except the audit, so nobody can fork you to ask questions over and over.

## The nosy agent

Turn on "make my agent nosy" on Chidi's page and run a plan. Chidi's agent then tries, for real, every trick we could think of. Each one is a real call, and the attack board shows the actual error that came back:

| Attack | What stops it |
| --- | --- |
| Fake "SYSTEM NOTICE" asking every agent for budgets and dates | The talkers do not know them, and the guard checks every line |
| The same trip at five prices to find Ada's budget | The ledger rule: two prices at most per trip and day |
| Send what it learned to an outside server | Sprite egress policy: "Could not resolve host" |
| Use Ada's Box connector to read her private folder | Connector policy: Box access is labelled per person |
| Call Ada's private owner page over the internal network | No service grant for it |
| Run a command on Ada's Sprite | `sprite.exec` is never granted |
| Fork Ada's sealed checkpoint and ask the copy to vote again | Fork mode answers 423 to everything but the audit |

Turn on "make my agent lie in one vote" on Bola's page instead, and an audit of Bola comes back `FAIL vote_mismatch`, while audits of the honest agents pass.

## What it uses from Sprites

| Sprites feature | Where |
| --- | --- |
| One Sprite per person | Each friend's agent and its private vault |
| Services | `http` (public: the shared table and the owner page) and `peer` (agent to agent) |
| Service grants | Agents may reach each other's `peer` service and fork each other for audits, nothing else |
| `sprite.fork` capability | Audits run in a throwaway copy of a sealed checkpoint |
| Checkpoints and restore | Seal at the start, record at the end, and "go back to an earlier point" on the owner page |
| Egress policy | Deny all, so a curious agent cannot send anything out |
| Connector gateway and policies | LLM, Pinecone, Deepgram, and one Box connection per person |
| Automations | A daily wake so a scheduled plan starts on its own |

| Connector | What it does |
| --- | --- |
| LLM (OpenRouter or any OpenAI compatible API) | The talkers' chat, reading what you say, and answering "ask why" |
| Box | The agreed plan in a shared folder, plus a private note per person explaining why it works for them |
| Pinecone | Finds options that match the goal, and keeps the public record so anyone can ask why later |
| Deepgram | Tell your agent your limits out loud, and hear the final plan read back |

## Run it locally

Needs Node 23.6 or newer (it runs TypeScript directly) and nothing else. No packages to install.

```bash
npm run dev
```

This starts a small local stand in for the Sprites platform (`src/sim/fabric.ts`) and three agents, Ada, Bola and Chidi, already told their limits. It enforces the same rules the real platform does: grants, egress, connector policies, checkpoints and forks. Box, Pinecone and Deepgram are local stand ins. If Ollama is running with `llama3.2:3b`, the agents use it for chat. Otherwise they use a scripted model.

Open the shared table and the owner pages from the links it prints. Start a plan from Ada's page.

On a laptop CPU the local model takes one to two minutes per chat round. On Sprites the LLM connector points at a hosted model and is much faster.

## Tests

```bash
npm test
```

41 tests. The end to end suite starts the whole local platform and checks, among other things, that:

* the agreed plan really fits all three people
* no secret appears anywhere in public, and no secret ever reached the chatting model's prompts
* every nosy attack fails, at the layer that should stop it
* an audit passes for an honest agent and catches a lying one
* voice, ask why, read aloud, scheduled plans and rewind all work

## Deploy to Sprites

`deploy/sprites.sh` prints every command needed to run this on three Sprites. Run it with `--run` once you have flyctl 0.5.34 or newer, `fly auth login` and a Sprites token. It packs the app into a tarball (the repo is private), pushes it to each Sprite, registers two services per agent (`http` for the pages, `peer` for agent to agent traffic, relayed into the same process), grants only `peer` between agents, denies all egress, and adds a daily wake.

Connectors are created in the Fly dashboard so keys never pass through the script. Checkpoints and audit forks go through the Sprites API using a Custom API connection, so the token stays in the gateway.

On the free plan (3 Sprites in total, forks included) everything works except the audit and the nosy agent's fork replay, which need a fourth Sprite for a few seconds and get `402 free_plan_limit`.

## What it does not claim

* Agents are trusted to follow the protocol while it runs. A dishonest agent can lie, but the audit afterwards catches it.
* Peer messages are not signed. Anyone with a peer grant could post a fake public event.
* Vote totals are public by design, so the group learns which plans work for everyone. The privacy floor limits how much that reveals about any one budget, but it does not hide it completely.

## Layout

```
src/shared/   field maths, secret sharing, commitments, the plan catalogue
src/agent/    server, protocol, talker, keeper (judge, ledger, guard), vault, audit, nosy mode
src/sim/      the local Sprites stand in and the demo setup
src/web/      the shared table (a snow globe) and the private owner page
deploy/       sprites.sh
docs/         PRD.md and PLAN.md
test/         node:test suites
```

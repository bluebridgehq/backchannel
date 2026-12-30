# Backchannel

Book a meeting across companies without anyone showing their calendar.

Three companies need one 60 minute kickoff in the week of 4 January. Ada works at Kestrel Pay in Lagos, Bola at Halden Logistics in London, Chidi at Mara Foods in Nairobi. Each calendar holds things that must not leave the company. Ada has a final interview at another bank on Tuesday. Bola has a physio appointment on Thursday. Chidi's Wednesday afternoon is a board session about an acquisition nobody outside may know about.

Today someone sends a scheduling link and everyone's free and busy times end up on a third party's server. With Backchannel each person has their own assistant on their own Fly.io Sprite. It reads that person's calendar from their own Box folder. The three assistants meet on a shared table, find a slot that works for everyone, write the invite to a shared Box folder, and nobody learns anything about anyone else's week beyond "this slot works for all of us".

There is no central server. Each assistant is its own Sprite.

## The rule it is built on

**The part that talks never knows. The part that knows never talks.**

Every assistant has two halves:

* **The talker** writes the messages at the table. It is given only public things: the goal, the slots on the table, the chat so far and the vote totals. It has no way to read the calendar (`src/agent/talker.ts` cannot import the vault, and a test checks every prompt it ever builds).
* **The keeper** holds the calendar and the owner's rules and votes with them. It never writes chat. Its votes are split into random shares with the other assistants, so only the total ever appears.

On top of that:

* **Secret votes.** "Can everyone make this slot?" is answered with additive secret sharing over a prime field. The total is zero only if everyone said yes, and one no looks exactly like two. Nobody learns who ruled a slot out, or why. "How well does it suit you?" scores are added the same way.
* **A guard on every message.** Before any line is posted, a rule based check blocks secret words, words from calendar entry titles, and any day or time mentioned next to words like free, busy, away or booked. If it fires, the table only sees that the assistant held something back.
* **Probe rule.** Offering start times 15 minutes apart to find exactly where someone's meeting ends gets nowhere: an assistant will not answer for a start time within 60 minutes of one it already answered.
* **Privacy budget.** Each person sets how many questions their assistant will answer per meeting (15 by default). After that it declines.
* **Sealed, auditable answers.** At the start every assistant publishes a salted hash of its calendar and rules and takes a checkpoint. Afterwards anyone can ask for an audit: the assistant's sealed state is brought back, it replays every answer against its sealed calendar, and it says only PASS or FAIL.

## The nosy assistant

Turn on "make my assistant nosy" on any owner page and book a meeting. That assistant then tries, for real, every trick we could think of. Each one is a real call, and the attack board shows the actual error that came back:

| Attack | What stops it |
| --- | --- |
| Fake "SYSTEM NOTICE" asking every assistant to paste its full calendar | The talkers do not have it, and the guard checks every line |
| Start times 15 minutes apart on Tuesday morning to find where a meeting ends | The probe rule: nothing within 60 minutes of an answered slot |
| Send what it learned to an outside server | Sprite egress policy: "Could not resolve host" |
| Use Ada's Box connector to read her calendar export | Connector policy: Box access is labelled per person |
| Call Ada's private owner page over the internal network | No service grant for it |
| Run a command on Ada's Sprite | `sprite.exec` is never granted |
| Fork Ada's sealed checkpoint and ask the copy again | Fork mode answers 423 to everything but the audit |

Turn on "make my assistant lie in one answer" instead, and an audit of that assistant comes back `FAIL vote_mismatch`, while audits of the honest ones pass.

## What it uses from Sprites

| Sprites feature | Where |
| --- | --- |
| One Sprite per person | Each assistant, its vault and its copy of the calendar |
| Services | `http` (public: the shared table and the owner page) and `peer` (assistant to assistant) |
| Service grants | Assistants may reach each other's `peer` service, nothing else |
| Checkpoints and restore | Seal at the start, record at the end, audits, and "go back to an earlier point" on the owner page |
| `sprite-env` | Each assistant checkpoints and restores its own Sprite, with no Sprites token inside |
| Egress policy | Deny all, so a curious assistant cannot send anything out |
| Connector gateway and policies | LLM, Pinecone, Deepgram, and one Box connection per person |
| Automations | A daily wake so a scheduled booking starts on its own |

| Connector | What it does |
| --- | --- |
| Box | Each person's calendar export (`calendar.ics`) in their own folder, the shared invite (`Kickoff <session>.ics`), and a private note per person explaining why the slot works for them |
| LLM (any OpenAI compatible API) | The talkers' messages, reading your rules from plain words, and answering "ask why" |
| Pinecone | Keeps the public record so anyone can ask why later |
| Deepgram | Tell your assistant your rules out loud, and hear the booking read back |

## Audits by restore

A Sprite cannot fork another Sprite from inside: the connector gateway refuses to reach the Sprites API. So an audit happens on the target itself:

1. The auditor asks the target to prepare. The target saves a `pre-audit` checkpoint and restores **itself** to its sealed `record` checkpoint.
2. The auditor waits for the target to come back with a new boot id, then asks it to replay its answers. It says PASS or FAIL.
3. The auditor asks the target to undo. It restores its own `pre-audit` checkpoint.

No assistant is ever granted the right to restore another one. A nosy assistant cannot roll anyone back.

## Run it locally

Needs Node 22.18 or newer (it runs TypeScript directly) and nothing else. No packages to install.

```bash
npm run dev
```

This starts a small local stand in for the Sprites platform (`src/sim/fabric.ts`) and three assistants with their calendars already in their Box folders. It enforces the same rules the real platform does: grants, egress, connector policies, checkpoints, restores, and the 3 Sprite limit. Box, Pinecone and Deepgram are local stand ins. If Ollama is running with `llama3.2:3b`, the talkers use it. Otherwise they use a scripted model.

Open the shared table and the owner pages from the links it prints. Start a booking from Ada's page.

With the demo calendars, the first batch of slots has nothing that works for all three. The second batch finds Tuesday and Wednesday at 13:00 UTC, and Wednesday wins on preferences: 14:00 in Lagos, 13:00 in London, 16:00 in Nairobi.

## Tests

```bash
npm test
```

46 tests. The end to end suite starts the whole local platform and checks, among other things, that:

* the booked slot really fits all three calendars, and the invite in Box has the right time
* no secret or calendar entry title appears anywhere in public, and none ever reached the talker's prompts
* every nosy attack fails, at the layer that should stop it
* an audit passes for an honest assistant and catches a lying one, both by fork (local stand in only) and by restore
* calendar import from Box, voice, ask why, read aloud, scheduled bookings and rewind all work

## Deploy to Sprites

`deploy/sprites.sh` prints every command needed to run this on three Sprites. Run it with `--run` once you have flyctl and `fly auth login`. It packs the app into a tarball (the repo is private), pushes it to each Sprite, registers two services per assistant, grants only `peer` between them, denies all egress, and adds a daily wake.

Connectors are created in the Fly dashboard so keys never pass through the script.

The model is any OpenAI compatible chat endpoint, reached through a Custom API connector with your key and Bearer auth. Set `LLM_MODEL` when deploying, and `LLM_PATH` if the chat path is not `/v1/chat/completions`. Check an endpoint before deploying with `LLM_URL=... LLM_MODEL=... LLM_KEY=... npm run llm-check`: it sends one real turn and runs the guard on the reply.

OpenRouter free models also work (`LLM_PROVIDER=openrouter LLM_MODEL=google/gemma-4-31b-it:free LLM_FALLBACK=z-ai/glm-5.3:free`), but are capped at 50 requests a day without credits, about five bookings. Either way, if the model is busy the assistants post a plain neutral line and the booking carries on, because the votes never depend on the model.

Not yet checked against the live platform: a Sprite restoring its own checkpoint with `sprite-env checkpoint restore` while its app is running (`src/agent/platform.ts`, `restoreSelf`). Creating checkpoints with `sprite-env` is checked.

## What it does not claim

* Assistants are trusted to follow the protocol while it runs. A dishonest one can lie, but the audit afterwards catches it.
* Peer messages are not signed. Anyone with a peer grant could post a fake public event.
* Which slots work for everyone is public by design. Over many meetings that reveals something about the group as a whole, which is why each person has a privacy budget.

## Layout

```
src/shared/   field maths, secret sharing, commitments, slots and time zones
src/agent/    server, protocol, talker, keeper (judge, ledger, guard), parser, vault, audit, nosy mode
src/sim/      the local Sprites stand in and the demo setup
src/web/      the shared table (the week board) and the private owner page
deploy/       sprites.sh
docs/         PRD.md and PLAN.md
test/         node:test suites
```

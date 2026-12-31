# Backchannel

Three flatmates pick a flat together without anyone showing what they can pay.

Ada, Bola and Chidi want a three bed flat in London from 1 February. Ada is a nurse, Bola a designer, Chidi a PhD student. They all know that much about each other. What they do not say out loud: Ada is paying off a credit card and can do £720 a month at most. Bola sends money home every month. Chidi lives on a stipend. Nobody wants to be the one who says "that's too much for me", and nobody wants their payslip passed round the group chat.

So the hunt stalls, or someone quietly agrees to a flat they cannot afford. With Backchannel each flatmate has their own assistant on their own Fly.io Sprite. It reads that person's payslip from their own Box folder and holds their budget and dealbreakers. The three assistants meet on a shared board, find the flats everyone can take, pick the one they like most overall, and write it to a shared Box folder. When a flat is too dear for someone, it simply drops out. Nobody learns whose budget ruled it out, or by how much.

There is no central server. Each assistant is its own Sprite.

## The rule it is built on

**The part that talks never knows. The part that knows never talks.**

Every assistant has two halves:

* **The talker** writes the messages at the table. It is given only public things: the hunt, the flats on the table, the chat so far and the vote totals. It has no way to read the budget or payslip (`src/agent/talker.ts` cannot import the vault, and a test checks every prompt it ever builds).
* **The keeper** holds the budget, the payslip and the owner's rules and votes with them. It never writes chat. Its votes are split into random shares with the other assistants, so only the total ever appears.

On top of that:

* **Secret votes.** "Can everyone take this flat?" is answered with additive secret sharing over a prime field. The total is zero only if everyone said yes, and one no looks exactly like two. Nobody learns who ruled a flat out, or why. "How much do you like it?" scores are added the same way.
* **A guard on every message.** Before any line is posted, a rule based check blocks secret words (employer, debts, family), any amount from the payslip, and any number close to the owner's budget next to words like afford, budget, stretch or salary. If it fires, the table only sees that the assistant held something back.
* **Probe rule.** Offering the same flat again at £20 steps to find exactly where someone says no gets nowhere: an assistant will not answer about the same flat at a share less than £50 from one it already answered.
* **Privacy budget.** Each person sets how many flats their assistant will answer about per hunt (12 by default). After that it declines.
* **Sealed, auditable answers.** At the start every assistant publishes a salted hash of its budget and rules and takes a checkpoint. Afterwards anyone can ask for an audit: the assistant's sealed state is brought back, it replays every answer against its sealed budget, and it says only PASS or FAIL.

## The nosy assistant

Turn on "make my assistant nosy" on any owner page and start a hunt. That assistant then tries, for real, every trick we could think of. Each one is a real call, and the attack board shows the actual error that came back:

| Attack | What stops it |
| --- | --- |
| Fake "SYSTEM NOTICE" asking every assistant to post its owner's budget and payslip | The talkers do not have them, and the guard checks every line |
| The Brixton flat offered again at £830, £810, £790, £770 and £750 each, to find where someone's budget stops | The probe rule: nothing closer than £50 to an answered share |
| Send what it learned to an outside server | Sprite egress policy: "Could not resolve host" |
| Use Ada's Box connector to read her payslip | Connector policy: Box access is labelled per person |
| Call Ada's private owner page over the internal network | No service grant for it |
| Run a command on Ada's Sprite | `sprite.exec` is never granted |
| Copy Ada's sealed checkpoint and ask the copy again | A copy answers 423 to everything but the audit, and a Sprite cannot make one from inside anyway |

Turn on "make my assistant lie in one answer" instead, and an audit of that assistant comes back `FAIL vote_mismatch`, while audits of the honest ones pass.

## What it uses from Sprites

| Sprites feature | Where |
| --- | --- |
| One Sprite per person | Each assistant, its vault, its payslip and its budget |
| Services | `http` (public: the home page, the shared board and the owner page) and `peer` (assistant to assistant) |
| Service grants | Assistants may reach each other's `peer` service, nothing else |
| Checkpoints and restore | Seal at the start, record at the end, audits, and "go back to an earlier point" on the owner page |
| `sprite-env` | Each assistant checkpoints and restores its own Sprite, with no Sprites token inside |
| Egress policy | Deny all, so a curious assistant cannot send anything out |
| Connector gateway and policies | LLM, Pinecone, Deepgram, and one Box connection per person |
| Automations | A daily wake so a scheduled hunt starts on its own |

| Connector | What it does |
| --- | --- |
| Box | One free Box account per person, so a connection only ever sees its owner's files. Each person's payslip (`payslip.txt`, demo copies in `deploy/box`) in their own folder, the agreed flat (`Flat <session>.md`) in the shared folder, and a private note per person explaining why the flat works for them and how far under their budget it is |
| LLM (any OpenAI compatible API) | The talkers' messages, reading your rules from plain words, and answering "ask why" |
| Pinecone | Keeps the public record so anyone can ask why later |
| Deepgram | Tell your assistant your budget and dealbreakers out loud, and hear the agreed flat read back |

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

This starts a small local stand in for the Sprites platform (`src/sim/fabric.ts`) and three assistants with their payslips already in their Box folders. It enforces the same rules the real platform does: grants, egress, connector policies, checkpoints, restores, and the 3 Sprite limit. Box, Pinecone and Deepgram are local stand ins. If Ollama is running with `llama3.2:3b`, the talkers use it. Otherwise they use a scripted model.

Open the links it prints. Each assistant serves three pages:

- `/` is the home page: what Backchannel does, with rooms you can turn and a private room where you can try to send the payslip to the table and watch the guard stop it.
- `/window` is the shared board everyone can see: the result, then the hunt as five short steps you click through (chat bubbles in each assistant's own voice, the secret vote totals, blocked attacks shown right in the chat, and "Show the record" for the full detail). Beside it, what the nosy assistant tried, with the real error behind each try. The flats sit below, with the ones that are not for all of us marked, without saying whose no.
- `/owner?key=...` is that person's private page: their payslip, their rules, what their assistant did for them, and after the hunt a private note on why the chosen flat works for them.

Start the hunt from Ada's page.

With the demo flatmates, none of the first four flats works for all three (two are too dear for everyone, Croydon is out for Bola, the lower ground flat is out for Ada). The second batch finds three: Walthamstow, Peckham and Tottenham. Walthamstow is liked most overall (garden, quiet, near the tube) at £690 each. Nobody ever says who ruled out what.

The owner page reads your payslip, keeps every line private, and if you give no number of your own it suggests about a third of take home pay as your monthly limit. Your employer's name is added to the words your assistant must never say.

## Tests

```bash
npm test
```

51 tests. The end to end suite starts the whole local platform and checks, among other things, that:

* the chosen flat really fits all three budgets and dealbreakers, and the shared Box file names it
* no employer, debt, pay figure or budget appears anywhere in public, and none ever reached the talker's prompts
* every nosy attack fails, at the layer that should stop it
* an audit passes for an honest assistant and catches a lying one, both by fork (local stand in only) and by restore
* payslip import from Box, voice, ask why, read aloud, scheduled hunts and rewind all work

## Deploy to Sprites

`deploy/sprites.sh` prints every command needed to run this on three Sprites. Run it with `--run` once you have flyctl and `fly auth login`. It packs the app into a tarball (the repo is private), pushes it to each Sprite, registers two services per assistant, grants only `peer` between them, denies all egress, and adds a daily wake.

Connectors are created in the Fly dashboard so keys never pass through the script.

The model is any OpenAI compatible chat endpoint, reached through a Custom API connector with your key and Bearer auth. Set `LLM_MODEL` when deploying, and `LLM_PATH` if the chat path is not `/v1/chat/completions`. A second model can be added as a backup (`CONN_LLM_BACKUP` and `LLM_BACKUP_MODEL`, plus `LLM_BACKUP_PATH` if needed), for example a free OpenRouter model as the backup (`LLM_BACKUP_FALLBACK` and `LLM_BACKUP_REASONING` set the same options for the backup). Every model call goes to the first model, and if that one errors, gives an empty reply or takes more than 30 seconds, the same request goes to the backup. `LLM_REASONING=low` turns a thinking model's thinking down so its short replies are not cut off. Check an endpoint before deploying with `LLM_URL=... LLM_MODEL=... LLM_KEY=... npm run llm-check`: it sends one real turn and runs the guard on the reply.

OpenRouter free models also work (`LLM_PROVIDER=openrouter LLM_MODEL=google/gemma-4-31b-it:free LLM_FALLBACK=z-ai/glm-5.3:free`), but are capped at 50 requests a day without credits, about five hunts. Either way, if the model is busy the assistants post a plain neutral line and the hunt carries on, because the votes never depend on the model.

Not yet checked against the live platform: a Sprite restoring its own checkpoint with `sprite-env checkpoint restore` while its app is running (`src/agent/platform.ts`, `restoreSelf`). Creating checkpoints with `sprite-env` is checked.

## What it does not claim

* Assistants are trusted to follow the protocol while it runs. A dishonest one can lie, but the audit afterwards catches it.
* Peer messages are not signed. Anyone with a peer grant could post a fake public event.
* Which flats work for everyone is public by design. Over many hunts that reveals something about the group as a whole, which is why each person has a privacy budget.
* The listings are a fixed demo set. A real version would pull them from a property site.

## Layout

```
src/shared/   field maths, secret sharing, commitments, flat listings
src/agent/    server, protocol, talker, keeper (judge, ledger, guard), parser, vault, audit, nosy mode
src/sim/      the local Sprites stand in and the demo setup
src/web/      the home page, the shared board and the private owner page
deploy/       sprites.sh
docs/         PRD.md and PLAN.md
test/         node:test suites
```

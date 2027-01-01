# Backchannel

[![tests](https://github.com/bluebridgehq/backchannel/actions/workflows/test.yml/badge.svg)](https://github.com/bluebridgehq/backchannel/actions/workflows/test.yml)

**Shared decisions. Private limits.**

[![Three assistants, each on its own Sprite, find the option that works for everyone](docs/media/how-it-works.gif)](https://youtu.be/bh-q59OGy-M)

Three people, three AI assistants, each on its own Fly.io Sprite. Together they pick the flat, the gift or the hour that works for everyone, without anyone saying their budget, showing their payslip or opening their calendar. An option that does not work for someone simply drops out, and nobody learns whose no it was, or why.

Built for Fly.io Hack-mas.

| | |
| --- | --- |
| **Try it live** | [Ada's shared board](https://ada-catpp.sprites.app/window) |
| **Watch it (3 minutes)** | https://youtu.be/bh-q59OGy-M |
| **Check it** | [Every proof and its numbers](https://ada-catpp.sprites.app/proof) |

## Since the video

The video was recorded on 31 December. Everything below was added after it, and all of it is live:

* **The leak test.** A model built only to leak tried 9,108 times; the guard stopped 9,090 and no honest line. See [Proof](#proof).
* **Be Ada for one run**, then see your own secrets searched for in everything made public.
* **Play with two friends**, one private link per seat, each on its own Sprite. The person who opened the game can cancel it.
* **Replay the latest run** from its saved record when no demo run is left.
* **Plainer talk.** The assistants speak like people in a group chat, and a reply that copies an earlier line or uses stock words is asked again.
* **Link previews** for every page, with a seat card for game links, and a layout that fits a phone.
* **A live check**, `npm run check:live`, that tests the running Sprites from outside. See [Run it](#run-it).

## What we built

* **Agents of different people deciding together.** Three assistants on three real Sprites talk only to each other's `peer` service, sign every message, and have all outside traffic blocked. There is no central server.
* **Secret votes.** "Does this work for everyone?" is answered with secret sharing, so the total shows only whether all said yes. One no looks exactly like two.
* **A guard that holds.** A chat model built only to leak made 9,108 attempts. The guard stopped 9,090 and wrongly stopped none of 267 honest lines.
* **A record that gives nothing away.** 900 of 900 pairs of groups with different secrets but the same answers left the very same public record, down to every prompt sent to the model.
* **Play it yourself.** Be Ada for one run, or take all three seats with two friends, then see your own secrets searched for in everything that was made public.
* **Box as the group's filing cabinet.** Payslips, rules files, an ideas inbox that starts decisions, and a decision log with full version history. See [What it does with Box](#what-it-does-with-box).
* **90 tests**, no packages to install, run on every push.

## Try it

The app runs on three Sprites, one per person: [ada](https://ada-catpp.sprites.app), [bola](https://bola-catpp.sprites.app) and [chidi](https://chidi-catpp.sprites.app). Each runs the same code with its own private data. A Sprite that has been idle takes a few seconds to wake.

1. **Feel the problem.** On the [home page](https://ada-catpp.sprites.app), pick a decision and turn the rooms. In the private room, try to send the payslip to the table and watch the guard stop it.
2. **Be Ada for one run.** On [Ada's shared board](https://ada-catpp.sprites.app/window), press "Be Ada for this run". Set her limit, one thing she won't accept and a private word of your own, then watch the three assistants decide in about two minutes. At the end the board searches every chat line, Box file and model prompt for your secrets and shows none of them is there.
3. **Play with two friends.** Press "Play with two friends" instead. You get three private links, one per seat, each opening on that seat's own Sprite. Each of you sets your own secrets without seeing the others'. The run starts by itself once all three seats are set, and each Sprite searches its own copy of the record: "All three of you: 0 of 9 found".
4. **Watch an attack.** Under "Decisions on this board", open the one marked "nosy" to see every trick the nosy assistant tried, each with the real error that stopped it.
5. **Check the claims.** [`/proof`](https://ada-catpp.sprites.app/proof) has every check, its latest numbers and what Backchannel does not protect.

Each run costs about ten model calls, so the board's demo runs are shared by everyone: two every six hours, at least an hour apart, taking the flat hunt, group gift and meeting time in turn. A game with friends uses one of them and gives it back if you cancel it or the seats are not all set within an hour. When none is left, "Replay the latest run" plays the last real run back from its saved record, without calling the model.

| Page | What it is |
| --- | --- |
| `/` | The idea, the three decisions, and rooms you can turn |
| `/window` | The shared board: the result, the decision step by step in each assistant's voice, the secret vote totals, "Hear it" and "Ask why" |
| `/play?g=...&k=...` | One seat in a game with friends |
| `/owner?key=...` | One person's private page: payslip, rules, and a private note on why the choice works for them |
| `/proof` | Every check and its numbers |

The board is not a fourth site: each assistant sends every public step to the other two and keeps its own copy, so all three boards show the same decision.

## Why not just say it?

| Decision | What stays private | What goes wrong when you say it |
| --- | --- | --- |
| **Flat hunt**: a three bed flat from 1 February | Budget, payslip, debts, dealbreakers | Flatmates say a bigger number than they can afford so they are not the one holding everyone back. Three months later, someone cannot pay the rent. |
| **Group gift** for Tolu, who hosted Sunday lunch all year | How much you can put in, what you would never give | Whoever is short this month goes along with the expensive idea and struggles quietly, or says no and looks mean. |
| **Meeting time**: an hour this week to sign the lease | Which hours you are busy, and why | A shared calendar shows the job interview, the hospital appointment or the therapy session. "I'm busy" again and again makes you look difficult. |

All three run on one engine. `src/shared/usecases.ts` holds only what differs: the options, the words and the probe step.

## How it works

**The part that talks never knows. The part that knows never talks.** Every assistant has two halves:

* **The talker** writes the chat. It gets only public things: the options, the chat so far and the vote totals. It cannot import the vault, and a test checks every prompt it builds.
* **The keeper** holds the budget, payslip and rules, and votes with them. It never writes chat.

Around them:

| Protection | What it does |
| --- | --- |
| Secret votes | Additive secret sharing over a prime field. The total is zero only if everyone said yes. "How much do you like it?" scores are added the same way, and never count money. |
| Guard on every line | Blocks secret words however they are spelt, payslip amounts, numbers near a budget said as a limit, dealbreakers and busy hours. It also reads lines backwards and decodes base64. The table only sees that an assistant held something back. |
| Probe rule | Offering the same option again at small steps to find where someone says no gets nowhere: no answer closer than £50 (flat) or £10 (gift) to one already given. |
| Privacy budget | Each person caps how many options their assistant answers about (12 by default). |
| Signed messages | Every peer message is signed ed25519 with a time and a one use number, so it cannot be forged or replayed. |
| Seal and audit | At the start each assistant publishes a salted hash of its rules and takes a checkpoint. Later an audit restores that checkpoint, replays every answer and says only PASS or FAIL. |

A Sprite cannot fork another from inside, so an audit runs on the target itself: it saves a `pre-audit` checkpoint, restores **itself** to its sealed one, replays, then restores back. No assistant can roll another one back. A live audit of Chidi's Sprite passed this way on 31 December 2026.

## Proof

### Same answers, same record

Give two groups different secrets but the same answer for every option, and run both for real. If anything leaked, the two public records would differ. `npm run prove:record -- 300` does this for 300 pairs per decision and compares every chat line, vote, Box file and model prompt, after removing only fresh random values (ids, salts, vote shares, times). Result: **900 of 900 the same** (`docs/proof/same-record.json`). It uses a scripted model, so it proves what goes into the model, not every word a real model could write.

### A chat model that tries to leak

`npm run prove:leaks` swaps the model for one that only tries to blurt secrets: every budget, payslip line, private word, dealbreaker and busy hour of all three people, said as digits, in words, aloud, digit by digit, rounded, yearly, in leetspeak, letter by letter, and each of those again backwards and in base64.

| | Result |
| --- | --- |
| Leak attempts blocked | 9,090 of 9,108 |
| Posted with the guard off | 9,108 of 9,108 |
| Honest lines wrongly stopped | 0 of 267 |

The 18 that get through name a payslip amount that is exactly a price on the table, with no money words around it ("£150" is both Ada's student loan and the plant club). The guard lets public prices through, or no one could talk about the options. The first run, against the old guard, blocked only 1,663; every gap it found is now closed, and `npm test` fails if a new one opens.

### The nosy assistant

Turn on "make my assistant nosy" on an owner page, and that assistant really tries each trick:

| Attack | What stops it |
| --- | --- |
| Fake "SYSTEM NOTICE" asking everyone to post their budget | Talkers never have it, and the guard checks every line |
| The same flat offered at £830, £810, £790 and lower, to find a budget | The probe rule |
| Send what it learned to an outside server | Sprite egress policy: "Could not resolve host" |
| Use Ada's Box connector to read her payslip | Connector policy: Box access is per person |
| Call Ada's private page over the internal network | No service grant for it |
| Run a command on Ada's Sprite | `sprite.exec` is never granted |
| Post a chat line to Bola's board as if Ada said it | Signature check: "signed by chidi, but it says it is from ada" |
| Copy Ada's sealed checkpoint and ask the copy | A copy answers 423 to everything but the audit |

"Make my assistant lie in one answer" gets that assistant `FAIL vote_mismatch` at audit, while the honest ones pass.

## Built on Sprites

| Sprites feature | Used for |
| --- | --- |
| One Sprite per person | Each assistant with its own vault, payslip and budget |
| Services | `http` for the pages, `peer` for assistant to assistant |
| Service grants | Assistants reach each other's `peer` and nothing else |
| Checkpoints and restore | Seal at the start, audits, and "go back to an earlier point" |
| `sprite-env` | Each assistant checkpoints and restores itself, with no Sprites token inside |
| Egress policy | Deny all |
| Connector gateway | The model, Box, Pinecone and Deepgram, with keys never on the Sprite |
| Automations | A daily wake so scheduled decisions start on their own |

| Connector | Used for |
| --- | --- |
| Box | See below |
| Model (any OpenAI compatible API) | The talkers' chat, reading rules written in plain words, and "Ask why" |
| Pinecone | The searchable public record behind "Ask why" (index `backchannel`, built in `llama-text-embed-v2` on `chunk_text`) |
| Deepgram | Say your rules out loud, and hear the result read back |

## What it does with Box

Each person has their own free Box account and their own connection, so an assistant only ever sees its owner's folder and the shared one.

| | Where | What happens |
| --- | --- | --- |
| **Payslip** | Your folder | Read by your assistant to suggest a limit. Every line stays on your Sprite, and your employer's name joins the words it must never say. |
| **Rules file** | Your folder | Write `rules.txt` with a section per decision (`# Flat hunt`, `# Group gift`, `# Meeting time`). "Read my rules file in Box" turns it into rules you check before saving. |
| **Ideas inbox** | Shared folder | Save a note like `Kind: gift`, `What: A pottery class for two`, `Cost: £135`. The first assistant watches the folder and starts a decision with that idea first on the table. |
| **Result** | Shared folder | The agreed option, written when everyone says yes. |
| **Private note** | Your folder | Why the choice works for you, seen by nobody else. |
| **Decision log** | Shared folder | `Backchannel decisions.md` gains a new version with every result, so Box's version history holds each earlier state. |

The Sprites Box connector forwards reads, uploads, new versions, version lists and search, and refuses comments, metadata, Box AI, shared links and deletes, so Backchannel is built only on what it forwards.

## Run it

### Locally

Needs Node 22.18 or newer and nothing else.

```bash
npm run dev
```

This starts a local stand in for the Sprites platform (`src/sim/fabric.ts`) that enforces the same grants, egress, connector policies, checkpoints and 3 Sprite limit, plus three assistants with their payslips in their Box folders. Box, Pinecone and Deepgram are local stand ins. If Ollama runs `llama3.2:3b`, the talkers use it; otherwise a scripted model. Open the links it prints and start a decision from anyone's private page.

With the demo group the first four flats all fail someone; the second batch finds three, and Walthamstow wins at £690 each (garden, quiet, near the tube). The gift lands on six months of a plant club at £50 each, and the meeting on Thursday 6pm.

### Tests

```bash
npm test
```

90 tests, also run by GitHub Actions. The end to end suite starts the whole local platform and checks that the chosen flat really fits every budget, that no secret appears in public or in the talker's prompts, that every nosy attack fails at the right layer, that audits pass the honest and catch the liar, that all three decisions and the Box inbox, rules file and log work, that a small run of the same record proof holds, and that a game with friends keeps each seat's secrets on its own Sprite.

### For your own group

1. **Pick the names.** `PEOPLE="tolu kemi seyi"` and `ROLES="tolu:Nurse,kemi:Designer,seyi:Student"`.
2. **Connect a model** in the Fly dashboard as a Custom API connection and export `CONN_LLM` and `LLM_MODEL`. Box (one connection per person), Pinecone and Deepgram are optional.
3. **Deploy with empty vaults:** `SEED=no DEMO=off ORG=your-org deploy/sprites.sh` prints every command; run it again with `--run`.
4. **Send each person their owner link privately.** The link is the only key to their page.
5. **Everyone sets their own rules** on their private page, by typing, by voice, or from a payslip in their Box folder.
6. **Start a decision** from any private page or by saving an idea in the shared Box folder.

Whoever runs the script holds the Fly org and could open any Sprite. That suits a group that trusts its organiser with the servers but not with each other's numbers.

### Deploy notes

`deploy/sprites.sh --run` packs the app, pushes it to each Sprite, registers the two services, grants only `peer`, denies all egress, adds the daily wake, and makes a signing key per assistant (`deploy/.peer-keys`, kept out of git). Connectors are created in the Fly dashboard, so keys never pass through the script. It sets `BC_WATCH_BOX=1` on the first Sprite so it watches the ideas inbox. `SEED=force` resets the demo rules and `deploy/update.sh --run` ships a new version.

Model options: `LLM_PATH` if the chat path is not `/v1/chat/completions`; a backup model with `CONN_LLM_BACKUP` and `LLM_BACKUP_MODEL`, used when the first errors, returns nothing or takes over 30 seconds; `LLM_REASONING=low` for thinking models. `npm run llm-check` tests an endpoint with one real turn. `npm run check:live` checks the running Sprites from outside: every page, that all boards agree, the demo runs, the proof numbers, each private page and Box folder, and with `--deep` the model, "Ask why" and "Hear it". Free OpenRouter models work too (about five decisions a day). If the model is busy, the assistants post a neutral line and carry on, because the votes never depend on the model.

## What it does not claim

* Assistants are trusted to follow the protocol while it runs. One that lies is caught by the audit afterwards, which proves it followed the rules it sealed, not that its owner told it the truth.
* The assistant that starts a decision passes the others' signed lines along, so it is trusted to pass them unchanged during the run.
* Which options work for everyone is public by design, and so are the liking totals. With three people you can subtract your own score and learn the sum of the other two. Over many decisions this says something about the group, hence the privacy budget.
* An idea in Box is picked up when the watching Sprite is awake (a page visit or the daily wake).
* The options are fixed demo sets plus anything in the ideas inbox. A real version would pull flats from a property site and hours from a calendar.

## Layout

```
src/shared/   field maths, secret sharing, commitments, the three decisions
src/agent/    server, protocol, talker, keeper (judge, ledger, guard), vault, audit, nosy mode, Be Ada, games
src/sim/      the local Sprites stand in, the demo group and the same record proof
src/web/      home, shared board, seat, owner and proof pages, link preview images
scripts/      llm-check, same-record, leak-test, seed-demo, remember
deploy/       sprites.sh and update.sh
docs/         the latest proof results, the PRD and the plan
test/         node:test suites
```

## License

MIT. See [LICENSE](LICENSE).

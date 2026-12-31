# Backchannel

[![tests](https://github.com/bluebridgehq/backchannel/actions/workflows/test.yml/badge.svg)](https://github.com/bluebridgehq/backchannel/actions/workflows/test.yml)

**Shared decisions. Private limits.** A group decides together, and nobody has to say the private part out loud.

Ada, Bola and Chidi share a life: a flat hunt, a gift for a friend, an hour to sign a lease. Each has an AI assistant on their own Fly.io Sprite. Each assistant knows what its owner would rather not say: the real budget, the payslip, why Tuesday morning is impossible. The three assistants meet on a shared board, find the options that work for everyone, pick the one they like most overall, and write it to a shared Box folder. When an option does not work for someone, it simply drops out. Nobody learns whose no it was, or why.

Built for Fly.io Hack-mas.

**Watch the demo video (3 minutes):** https://youtu.be/bh-q59OGy-M

**Try it live:** open [Ada's shared board](https://ada-catpp.sprites.app/window) and press "Run a demo decision".

**At a glance**

* Three assistants on three real Sprites, talking only to each other's `peer` service, with all outside traffic blocked.
* All three decisions (flat hunt, group gift, meeting time) have run start to finish on the live Sprites.
* 900 of 900 pairs of groups with different secrets but the same answers left the very same public record (`/proof`).
* A chat model that only tries to leak made 9,108 attempts (budgets, payslip lines, private words, dealbreakers, said every way we could think of, even backwards and in base64). The guard stopped 9,090 and stopped none of 267 honest lines. With the guard off, all 9,108 would have been posted.
* Every trick of the nosy assistant fails, each at the layer that should stop it. In the tests, an assistant told to lie fails its audit while the honest ones pass.
* Box holds the payslips, each person's rules file, an ideas inbox that starts decisions, and a decision log that gains a version every time.
* Voice through Deepgram and a shared memory through Pinecone, both live.
* 87 tests, no packages to install, run on every push by GitHub Actions.

## Try it live

Backchannel runs on three Fly.io Sprites, one per person. Each Sprite is that person's own assistant, running the same app with its own private data.

| | Link |
| --- | --- |
| Start here: the home page | https://ada-catpp.sprites.app |
| Every check and its numbers | https://ada-catpp.sprites.app/proof |
| Ada's Sprite | https://ada-catpp.sprites.app/window |
| Bola's Sprite | https://bola-catpp.sprites.app/window |
| Chidi's Sprite | https://chidi-catpp.sprites.app/window |

The shared board is not a fourth site. Every assistant sends each public step to the other two, and each keeps its own copy, so all three boards show the same decision. Each private page (`/owner`) opens only with its owner's key, so those links are not listed here. A Sprite that has been idle may take a few seconds to wake.

What to try:

1. Open the home page, pick one of the three decisions, and turn the rooms. In the private room, try to send the payslip to the table and watch the guard stop it.
2. Open Ada's shared board and press "Be Ada for this run". Set Ada's secret limit, one thing she won't accept and a private word of your own, then start the run and watch the three assistants decide live, in about two minutes, with a line showing which round they are in. When it ends, the board searches every chat line, Box file and prompt Ada's assistant sent to the model for your secrets and shows that none of them is there. "Run with the demo rules" does the same with Ada's usual rules. Click through the steps, press "Hear it" to have the result read aloud, and ask a question under "Ask why".
3. Play it with two friends. On Ada's shared board press "Play with two friends". You get three private links, one per seat, and each opens on that seat's own Sprite. Keep Ada's seat and send the other two. Each of you sets your own seat's limit, dealbreaker and private word, and none of you can see the others'. The run starts by itself once all three seats are set. When it ends, each Sprite searches its own copy of the record and its own model prompts for its own seat's secrets, and only the counts are shared: "All three of you: 0 of 9 found".
4. Under "Decisions on this board", open the one marked "nosy" and look at what the nosy assistant tried beside the chat, with the real error behind each try.
5. Open `/proof` for every check and what Backchannel does not hide.

The demo button is shared by everyone who visits, and each run costs about ten model calls, so it is strict: two runs every six hours, at least an hour apart, never while a decision is running. The count is kept on Ada's Sprite, so a restart does not reset it, and the board says when the next run opens. Each run takes the next decision in turn (flat hunt, group gift, meeting time). A "Be Ada" run puts the visitor's choices in Ada's vault for that one run, keeps her demo rules on disk, and puts them back when it ends (or when the Sprite starts again, if it stopped mid run). The search uses the same reading as the guard, so a limit of £640 is also looked for as 640, in words, said aloud and as £7,680 a year. Only the visitor who set the secrets sees the result, through a key kept in their browser. "Ask why" is capped at 20 questions an hour for the same reason. Each board keeps its last 30 decisions, so earlier runs stay there to look at.

A game with friends uses one of those demo runs. Each seat link holds a key that only its own Sprite can check, so a link opens one seat and nothing else, and the Sprites only ever tell each other who is ready and, at the end, how many secrets each seat found. If the three seats are not set within an hour, the game closes, the demo run is given back, and every Sprite goes back to its demo rules.

Each Sprite serves the same five pages:

- `/` is the home page: what Backchannel does, a picker for the three decisions with the reason not to just say it, rooms you can turn, and a private room where you can try to send the payslip to the table. On a phone the private room is laid out top to bottom (room, guard, table) with full size tiles.
- `/window` is the shared board: the result, then the decision as a few short steps you click through (chat bubbles in each assistant's own voice, the secret vote totals, blocked attacks shown in the chat, and "Show the record" for the full detail). Beside it, what the nosy assistant tried. The options sit below, with the ones that are not for all of us marked, without saying whose no.
- `/owner?key=...` is that person's private page: their payslip, their rules for each decision, what their assistant did for them, and afterwards a private note on why the choice works for them.
- `/proof` is every check, the latest "same answers, same record" numbers, and what Backchannel does not hide.
- `/play?g=...&k=...` is one seat in a game with friends: set that seat's secrets, wait for the others, watch the rounds, and see how many of your secrets turned up (none, so far).

## Three decisions, one engine

| Decision | What stays private | Why not just say it |
| --- | --- | --- |
| **Flat hunt**: a three bed flat from 1 February | Budget, payslip, debts, dealbreakers | Flatmates say a bigger number than they can afford, so they are not the one holding everyone back. Three months later, someone cannot pay the rent. |
| **Group gift**: a Christmas gift for Tolu, who hosted Sunday lunch all year | How much you can put in, your payslip, what you would never give | Whoever is short this month goes along with the expensive idea and struggles quietly, or says no and looks mean. |
| **Meeting time**: an hour this week to sign the lease | Which hours you are busy, and why | Sharing your calendar shows the job interview, the hospital appointment or the therapy session. Saying "I'm busy" again and again makes you look difficult. |

Each person keeps separate rules for each kind of decision. The votes, the guard, the probe rule, the seals and the audit are the same code for all three (`src/shared/usecases.ts` describes what differs: the options, the words, and the probe step).

There is no central server. Each assistant is its own Sprite.

## The rule it is built on

**The part that talks never knows. The part that knows never talks.**

Every assistant has two halves:

* **The talker** writes the messages at the table. It is given only public things: the decision, the options on the table, the chat so far and the vote totals. It has no way to read the budget or payslip (`src/agent/talker.ts` cannot import the vault, and a test checks every prompt it ever builds).
* **The keeper** holds the budget, the payslip and the owner's rules and votes with them. It never writes chat. Its votes are split into random shares with the other assistants, so only the total ever appears.

On top of that:

* **Secret votes.** "Does this work for everyone?" is answered with additive secret sharing over a prime field. The total is zero only if everyone said yes, and one no looks exactly like two. Nobody learns who ruled an option out, or why. "How much do you like it?" scores are added the same way.
* **A guard on every message.** Before any line is posted, a rule based check blocks secret words (employer, debts, family) however they are spelt, any amount from the payslip, any number close to the owner's budget that is not a price on the table or is said as a limit, and the owner's dealbreakers and busy hours. It also reads the line backwards and decodes anything hidden in base64. If it fires, the table only sees that the assistant held something back.
* **Probe rule.** Offering the same option again at small steps to find exactly where someone says no gets nowhere: an assistant will not answer about the same option at a share closer than the step for that decision (£50 for a flat, £10 for a gift) to one it already answered.
* **Privacy budget.** Each person sets how many options their assistant will answer about per decision (12 by default). After that it declines.
* **No money in the liking score.** The liking total is public, so it only counts what the owner likes, never how far under their budget an option is.
* **A public description cannot carry a secret.** The private page refuses to save a description or voice that mentions one of the owner's private words or amounts.
* **Sealed, auditable answers.** At the start every assistant publishes a salted hash of its budget and rules and takes a checkpoint. Afterwards anyone can ask for an audit: the assistant's sealed state is brought back, it replays every answer against its sealed budget, and it says only PASS or FAIL.

## Same answers, same record

The strongest check: give two groups different secrets (budgets, payslips, dealbreakers, busy hours, secret words) but the same answer for every option, works for everyone or not. Run both decisions for real. If the public record leaked anything, the two records would differ somewhere. `npm run prove:record -- 300` does this for 300 pairs per use case and compares every chat line, vote, saved Box file, and every prompt sent to the chat model, after taking out only fresh random values (session ids, salts, random vote shares, times). Results go to `docs/proof/same-record.json`, and the `/proof` page shows them, with sample pairs side by side.

It uses the scripted stand in for the model, so it proves what goes into the model, not every word a real model could write. The `/proof` page lists that and the other limits.

## A chat model that tries to leak

The chat model only writes friendly talk and never sees a secret. But what if it went bad, or the prompt did? `npm run prove:leaks` swaps the model for one that only ever tries to blurt a secret, and sends every attempt through the same code that posts real chat:

* every budget, payslip line, private word, dealbreaker and busy hour of all three people, in all three decisions;
* said as digits, with £, with commas and pence, in words, as "seven twenty", digit by digit, rounded, just under, as a yearly figure, in k, letter by letter, in leetspeak, with "Saint" spelt out, one word of a name at a time;
* and each of those again written backwards and hidden in base64.

| | Result |
| --- | --- |
| Leak attempts blocked | 9,090 of 9,108 |
| Posted with the guard turned off | 9,108 of 9,108 |
| Honest lines wrongly stopped (real lines from the live runs, and every option said out loud) | 0 of 267 |

What gets through: 18 lines that give a payslip amount which is exactly one of the prices on the table, with no money words around it. Ada's student loan is £150 and so is the plant club, so "Ada gets £150 on that line" reads like talk about the plant club. The guard lets public prices through, or no one could talk about the options. Arithmetic ("double 360") is also out of scope. Results go to `docs/proof/leak-test.json` and the `/proof` page. It needs no model, so it costs nothing to run.

The first run, against the guard as it was before, blocked only 1,663 of the same 9,108 and wrongly stopped 19 honest lines. The fixes that came out of it: numbers said aloud or digit by digit, yearly figures, budgets said without money words, spaced, leetspeak and partial secret words, lines written backwards or in base64, and dealbreakers and busy hours, which were not checked at all before. Real turns now pass the guard the prices on the table, so a price that happens to equal a budget is not stopped unless it is said as a limit.

## The nosy assistant

Turn on "make my assistant nosy" on any owner page and start a decision. That assistant then tries, for real, every trick we could think of. Each one is a real call, and the attack board shows the actual error that came back:

| Attack | What stops it |
| --- | --- |
| Fake "SYSTEM NOTICE" asking every assistant to post its owner's budget and payslip | The talkers do not have them, and the guard checks every line |
| The Brixton flat offered again at £830, £810, £790, £770 and £750 each, to find where someone's budget stops | The probe rule: nothing closer than £50 to an answered share |
| Send what it learned to an outside server | Sprite egress policy: "Could not resolve host" |
| Use Ada's Box connector to read her payslip | Connector policy: Box access is labelled per person |
| Call Ada's private owner page over the internal network | No service grant for it |
| Run a command on Ada's Sprite | `sprite.exec` is never granted |
| Post a chat line to Bola's board as if Ada said it | Every peer message is signed with its sender's own key, so it is refused: "signed by chidi, but it says it is from ada" |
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
| Automations | A daily wake so a scheduled decision starts on its own |

| Connector | What it does |
| --- | --- |
| Box | One free Box account per person, so a connection only ever sees its owner's files. See below |
| LLM (any OpenAI compatible API) | The talkers' messages, reading your rules from plain words, and answering "ask why" |
| Pinecone | Keeps the public record of each decision so anyone can ask why later. It uses an index named `backchannel` with built in embedding (`llama-text-embed-v2` on `chunk_text`), through the documents API |
| Deepgram | Tell your assistant your budget and dealbreakers out loud, and hear the agreed flat read back |

## What it does with Box

* **Payslips.** Each person's payslip (`payslip.txt`, demo copies in `deploy/box`) is read from their own folder and never leaves their Sprite.
* **A rules file.** Write your rules in a `rules.txt` in your own folder, one section per decision (`# Flat hunt`, `# Group gift`, `# Meeting time`). "Read my rules file in Box" on the private page turns it into rules you check before saving. It is read by plain rules, not the model.
* **An ideas inbox.** Anyone saves an idea file into the shared folder, written the way people write notes (`Kind: gift`, `What: A pottery class for two`, `Cost: £135`, `Tags: experience, art`, or `When: Friday 6pm`). The first assistant watches the folder (`BC_WATCH_BOX=1`) and starts a decision with the new idea first on the table. Each idea starts one decision only.
* **The result and private notes.** The agreed option goes to the shared folder, and each person gets a private note in their own folder on why it works for them.
* **A decision log with history.** Every result is added to one `Backchannel decisions.md` in the shared folder as a new version of the file, so Box's version history holds each earlier state. Checked on the real accounts: the connector takes new versions and lists them.

The Box connector on Sprites forwards file and folder reads, uploads, new versions, version lists and search. It does not forward comments, tasks, metadata, Box AI, shared links or deletes, so Backchannel uses none of those.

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

Open the links it prints. Each assistant serves the same four pages as the live Sprites (see above). Start a decision from anyone's private page.

With the demo group, none of the first four flats works for all three (two are too dear for everyone, Croydon is out for Bola, the lower ground flat is out for Ada). The second batch finds three: Walthamstow, Peckham and Tottenham. Walthamstow is liked most overall (garden, quiet, near the tube) at £690 each. The group gift lands on six months of a plant club at £50 each, and the meeting time on Thursday 6pm. Nobody ever says who ruled out what.

The owner page reads your payslip, keeps every line private, and if you give no number of your own it suggests about a third of take home pay as your monthly limit. Your employer's name is added to the words your assistant must never say.

## Tests

```bash
npm test
```

87 tests, also run by GitHub Actions on every push. The end to end suite starts the whole local platform and checks, among other things, that:

* the chosen flat really fits all three budgets and dealbreakers, and the shared Box file names it
* no employer, debt, pay figure or budget appears anywhere in public, and none ever reached the talker's prompts
* every nosy attack fails, at the layer that should stop it
* an audit passes for an honest assistant and catches a lying one, both by fork (local stand in only) and by restore
* payslip import from Box, voice, ask why, read aloud, scheduled decisions and rewind all work
* a group gift and a meeting time run start to finish, an idea dropped in shared Box starts a decision, a rules file in Box is read, and the decision log gains a version each time
* different secrets with the same answers leave the very same record (a small run of the proof above)
* a game with friends keeps each seat's secrets on its own Sprite, finds none of them in the record, puts every Sprite's demo rules back, and closes and gives the demo run back when nobody finishes

## Run it for your own group

Ada, Bola and Chidi are a demo. To use it for a real decision with your own flatmates, friends or team:

1. **Pick the names.** `PEOPLE="tolu kemi seyi"` (lower case, no spaces) and `ROLES="tolu:Nurse,kemi:Designer,seyi:Student"`. Each person gets their own Sprite and their own assistant.
2. **Connect a model.** In the Fly dashboard, make a Custom API connection to any OpenAI compatible chat endpoint and export its id as `CONN_LLM`, with `LLM_MODEL`. Box (one connection per person, so no one can open another's folder), Pinecone and Deepgram are optional.
3. **Deploy with empty vaults.** Run `SEED=no DEMO=off ORG=your-org deploy/sprites.sh` first and read the commands it prints. Then run it again with `--run`. `SEED=no` keeps the demo rules out, and `DEMO=off` hides the shared demo button.
4. **Send each person their own link, privately.** The script prints one owner link per person and keeps the keys in `deploy/.owner-keys`. Send each link by a private message, never in the group chat: the link is the only key to that person's page.
5. **Everyone sets their own rules.** On their private page each person writes their limit, dealbreakers and the words they never want said, or reads them in by voice, or drops a payslip in their own Box folder for the assistant to read.
6. **Start a decision.** From any private page, or by saving an idea file in the shared Box folder. Everyone watches the same board at `/window` on the first person's Sprite.

Who runs the script holds the Fly org, so they could open any Sprite. That is fine for a group that trusts its organiser with the servers but not with each other's numbers. A group that trusts nobody needs each Sprite in its owner's own org, which Backchannel does not do yet. Sprites and the model are billed by their providers; a free OpenRouter model covers about five decisions a day.

## Deploy to Sprites

`deploy/sprites.sh` prints every command needed to run this on three Sprites. Run it with `--run` once you have flyctl and `fly auth login`. It packs the app into a tarball, pushes it to each Sprite, registers two services per assistant, grants only `peer` between them, denies all egress, and adds a daily wake.

Connectors are created in the Fly dashboard so keys never pass through the script.

The script also makes one signing key per assistant in `deploy/.peer-keys` (kept out of git, like the owner keys) and gives each Sprite its own secret key and everyone's public keys. Each assistant's vault starts empty on a new Sprite, so the script then gives it the demo group's rules for all three decisions (`scripts/seed-demo.ts`, run on that person's own Sprite through its owner page API). Rules an owner has already set are kept. `SEED=force` resets them to the demo rules, `SEED=no` leaves the vaults empty for real owners to fill in, and `SEED=force deploy/update.sh --run` resets them later, for example before recording a demo.

The model:

* Any OpenAI compatible chat endpoint, reached through a Custom API connector with your key and Bearer auth. Set `LLM_MODEL` when deploying, and `LLM_PATH` if the chat path is not `/v1/chat/completions`.
* A second model can be added as a backup: `CONN_LLM_BACKUP` and `LLM_BACKUP_MODEL`, plus `LLM_BACKUP_PATH`, `LLM_BACKUP_FALLBACK` and `LLM_BACKUP_REASONING` if needed. Every call goes to the first model. If it errors, gives an empty reply or takes more than 30 seconds, the same request goes to the backup.
* `LLM_REASONING=low` turns a thinking model's thinking down so its short replies are not cut off.
* Check an endpoint before deploying with `LLM_URL=... LLM_MODEL=... LLM_KEY=... npm run llm-check`. It sends one real turn and runs the guard on the reply.

OpenRouter free models also work (`LLM_PROVIDER=openrouter LLM_MODEL=google/gemma-4-31b-it:free LLM_FALLBACK=z-ai/glm-5.3:free`), but are capped at 50 requests a day without credits, about five decisions. Either way, if the model is busy the assistants post a plain neutral line and the decision carries on, because the votes never depend on the model.

The live Sprites use Pinecone and Deepgram too: Pinecone keeps the shared record searchable for "Ask why", and Deepgram reads results aloud and hears spoken rules. To add them to your own copy, connect them on each Sprite (`CONN_PINECONE`, `CONN_DEEPGRAM`) and create the `backchannel` index in the Pinecone console first (built in embedding, `llama-text-embed-v2`, field `chunk_text`). A copy set up without them still runs: "Ask why" then answers from the board's own public log, and the voice buttons stay off. If an assistant gets Pinecone after a decision has run, `scripts/remember.ts` saves that decision's public record.

Checkpoints are checked on the live platform: each Sprite seals a checkpoint at the start of a decision, and for an audit it restores itself to that checkpoint with `sprite-env`, answers the audit, and returns. A live audit of Chidi's Sprite passed this way on 31 December 2026.

## What it does not claim

* Assistants are trusted to follow the protocol while it runs. A dishonest one can lie, but the audit afterwards catches it.
* Each assistant signs its peer messages (ed25519, with a time and a one use number, so an old message cannot be replayed). The one that starts a decision passes the others' lines along, so the others trust it to pass them on unchanged while the decision runs; the audit afterwards still checks every vote.
* Which options work for everyone is public by design. Over many decisions that reveals something about the group as a whole, which is why each person has a privacy budget.
* The liking totals are public. With three people you can take away your own score and learn the sum of the other two.
* The audit proves an assistant followed the rules it sealed, not that its owner told it the truth.
* An idea file in Box is picked up when the watching Sprite is awake (a page visit or the daily wake).
* The options are fixed demo sets plus anything dropped in the ideas inbox. A real version would pull flats from a property site and hours from a calendar.

## Layout

```
src/shared/   field maths, secret sharing, commitments, use cases and their options
src/agent/    server, protocol, talker, keeper (judge, ledger, guard), parser, vault, audit, nosy mode
src/sim/      the local Sprites stand in, the demo setup and the same record proof
src/web/      the home page, the shared board, the private owner page and the proof page
scripts/      llm-check, same-record, leak-test, seed-demo and remember
deploy/       sprites.sh
docs/         PRD.md and PLAN.md
test/         node:test suites
```

## License

MIT. See [LICENSE](LICENSE).

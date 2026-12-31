// Saves the last decision's public record to the shared memory, for an assistant that got a
// Pinecone connection after that decision ran. Run it on the assistant's own Sprite:
//   BC_PLATFORM=sprites BC_DATA=/home/sprite/data/ada BC_CONN_PINECONE=<id> node --experimental-strip-types scripts/remember.ts
import { resolve } from "node:path";
import { openStore, publicState } from "../src/agent/store.ts";
import { platformFromEnv } from "../src/agent/platform.ts";
import { makeClients } from "../src/agent/connectors.ts";
import { memoryRecords } from "../src/agent/protocol.ts";

const store = openStore(resolve(process.env.BC_DATA ?? ".data/ada"));
const events = store.events();
const { session, decision } = publicState(events);
if (!session || !decision) {
  console.log("No finished decision to remember.");
  process.exit(0);
}
const recs = memoryRecords(events, session);
await makeClients(platformFromEnv(process.env), process.env).pineconeUpsert("memory", recs);
console.log(`Saved ${recs.length} public records from ${session}.`);

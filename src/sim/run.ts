import { resolve } from "node:path";
import { rmSync } from "node:fs";
import { startFabric } from "./fabric.ts";
import { demoOptions, seed, ownerKey, PEOPLE, scriptedChat } from "./demo.ts";

const args = new Set(process.argv.slice(2));
const root = resolve(".sim");
if (!args.has("--keep")) rmSync(root, { recursive: true, force: true });

let useScripted = args.has("--scripted");
if (!useScripted) {
  try {
    await fetch("http://127.0.0.1:11434/v1/models");
  } catch {
    console.log("Ollama is not running, so the agents will use the scripted model. Start Ollama for real replies.");
    useScripted = true;
  }
}

const fabric = await startFabric(demoOptions(root, { port: Number(process.env.BC_FABRIC_PORT ?? 7700), quiet: args.has("--quiet"), ...(useScripted ? { chat: scriptedChat } : {}) }));
if (!args.has("--empty")) await seed(fabric.agentUrl);

console.log("\nBackchannel is running locally.\n");
console.log(`  Shared window:  ${fabric.agentUrl("ada")}/window`);
for (const p of PEOPLE) console.log(`  ${p.padEnd(6)} owner:   ${fabric.agentUrl(p)}/owner?key=${ownerKey(p)}`);
console.log(`\n  Model: ${useScripted ? "scripted (tests)" : "Ollama llama3.2:3b"}. Box, Pinecone and Deepgram are local stand ins.\n`);

process.on("SIGINT", async () => {
  await fabric.close();
  process.exit(0);
});

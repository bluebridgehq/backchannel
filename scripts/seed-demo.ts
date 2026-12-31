/**
 * Gives a deployed assistant the demo group's rules, so a decision can start straight away.
 * Run on the person's own Sprite by deploy/sprites.sh:
 *   node --experimental-strip-types scripts/seed-demo.ts ada http://localhost:8080 <owner key> [--force]
 * Rules the owner already set are kept unless --force is given.
 */
import { seedOne, SEED } from "../src/sim/demo.ts";

const [name, url, key] = process.argv.slice(2);
if (!name || !url || !key || !SEED[name]) {
  console.error("usage: seed-demo.ts <ada|bola|chidi> <url> <owner key> [--force]");
  process.exit(2);
}

// The service may still be starting right after it is registered.
for (let i = 0; ; i++) {
  try {
    const r = await fetch(`${url}/owner/api/state?key=${encodeURIComponent(key)}`);
    if (r.ok) break;
    if (r.status === 401 || r.status === 403) throw new Error(`the owner key was refused (${r.status})`);
  } catch (e) {
    if (String(e).includes("refused")) throw e;
  }
  if (i >= 45) throw new Error(`${url} did not answer within 90 seconds`);
  await new Promise((ok) => setTimeout(ok, 2000));
}

const set = await seedOne(name, url, key, { force: process.argv.includes("--force") });
console.log(set.length ? `${name}: demo rules set for ${set.join(", ")}` : `${name}: already has rules for every decision, left as they are`);

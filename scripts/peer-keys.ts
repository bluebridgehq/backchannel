// Makes one signing key per assistant, once, and keeps them in a private file (never printed).
// Usage: node scripts/peer-keys.ts deploy/.peer-keys ada bola chidi
// Then: node scripts/peer-keys.ts deploy/.peer-keys --secret ada   or   --pubs
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { newPeerKey } from "../src/shared/peersig.ts";

const [file, ...rest] = process.argv.slice(2);
if (!file) throw new Error("give the keys file");
const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
const get = (k: string) => lines.find((l) => l.startsWith(`${k}=`))?.slice(k.length + 1);

if (rest[0] === "--secret") process.stdout.write(get(`${rest[1]}.secret`) ?? "");
else if (rest[0] === "--pubs") process.stdout.write(lines.filter((l) => l.includes(".pub=")).map((l) => l.replace(".pub=", ":")).join(","));
else {
  for (const p of rest) {
    if (get(`${p}.secret`)) continue;
    const k = newPeerKey();
    lines.push(`${p}.secret=${k.secret}`, `${p}.pub=${k.pub}`);
  }
  writeFileSync(file, lines.join("\n") + "\n");
  chmodSync(file, 0o600);
}

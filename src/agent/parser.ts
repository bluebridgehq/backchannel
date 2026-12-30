/** Owner side only: turns what the owner said into constraints for them to confirm. */
import type { Constraints } from "../shared/types.ts";
import { TAGS } from "../shared/catalog.ts";
import { numbersIn } from "./guard.ts";
import type { ChatCall } from "./talker.ts";

export const DATES = ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"];
const TAG_WORDS: Record<string, string[]> = {
  beach: ["beach", "sea", "sand", "ocean"], boat: ["boat", "water", "kayak"], food: ["food", "eat", "suya", "jollof", "brunch", "lunch"],
  music: ["music", "concert", "dj", "live"], club: ["club", "clubs", "clubbing", "party"], quiet: ["quiet", "calm", "chill", "relax"],
  outdoors: ["outdoor", "outdoors", "nature", "walk"], culture: ["art", "museum", "history", "culture", "gallery"], games: ["games", "board"],
  late: ["late", "night"], family: ["family", "kids"], luxury: ["luxury", "fancy", "posh"], cheap: ["cheap"], drive: ["drive", "road trip"],
};

function clampConstraints(raw: Partial<Constraints>): Constraints {
  const tags = TAGS as readonly string[];
  const likeTags: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw.likeTags ?? {})) if (tags.includes(k) && typeof v === "number") likeTags[k] = Math.max(-3, Math.min(3, Math.round(v)));
  return {
    budget: Math.max(0, Math.round(Number(raw.budget) || 0)),
    privacyFloor: typeof raw.privacyFloor === "number" ? Math.max(0, Math.min(0.5, raw.privacyFloor)) : 0.2,
    dates: (raw.dates ?? []).filter((d) => DATES.includes(d)),
    avoidTags: (raw.avoidTags ?? []).filter((t) => tags.includes(t)),
    likeTags,
    secretWords: (raw.secretWords ?? []).filter((w) => typeof w === "string" && w.trim()).map((w) => w.trim()).slice(0, 12),
  };
}

/** Rules that do not need a model. Used to check and fill in what the model returns. */
export function heuristic(text: string): Constraints {
  const t = text.toLowerCase();
  const nums = numbersIn(text).filter((n) => n >= 1000);
  const budget = nums.length ? Math.max(...nums) : 0;
  let dates = [...DATES];
  const DAY = "(31st|thirty.first|new year'?s eve|1st|first|new year'?s day|2nd|second|3rd|third)";
  const dayOf = (w: string) =>
    /31|thirty|eve/.test(w) ? "2026-12-31" : /1st|first|day/.test(w) ? "2027-01-01" : /2nd|second/.test(w) ? "2027-01-02" : "2027-01-03";
  const only = t.match(new RegExp(`only (?:free )?(?:on )?(?:the )?${DAY}(?:(?: and|,| or) (?:the )?${DAY})?`));
  const from = t.match(new RegExp(`(?:from|after|starting) (?:the )?${DAY}`));
  if (only) dates = [only[1], only[2]].filter(Boolean).map(dayOf);
  else if (from) dates = dates.filter((d) => d >= dayOf(from[1]));
  if (/(not|nothing|can'?t|cannot)[^.]*before (the )?(1st|first|new year)/.test(t)) dates = dates.filter((d) => d >= "2027-01-01");
  if (/(not|can'?t|cannot)[^.]*(new year'?s eve|31st)/.test(t)) dates = dates.filter((d) => d !== "2026-12-31");
  if (/(back|travel|away)[^.]*(2nd|second)/.test(t)) dates = dates.filter((d) => d !== "2027-01-01" && d !== "2026-12-31");
  const secretWords = [...text.matchAll(/(?:[Dd]on'?t|[Dd]o not|[Nn]ever) (?:mention|bring up|say) ([A-Za-z][\w']*(?: [A-Z][\w']*)?)/g)].map((m) => m[1]);
  const avoidTags: string[] = [];
  const likeTags: Record<string, number> = {};
  for (const [tag, ws] of Object.entries(TAG_WORDS)) {
    for (const w of ws) {
      const neg = new RegExp(`\\b(no|not|hate|avoid|without|never)\\b[^.,]{0,12}\\b${w}`);
      const pos = new RegExp(`\\b(love|like|enjoy|want|prefer|fancy)\\b[^.]{0,30}\\b${w}`);
      if (neg.test(t)) { if (!avoidTags.includes(tag)) avoidTags.push(tag); }
      else if (pos.test(t)) likeTags[tag] = 2;
    }
  }
  return clampConstraints({ budget, dates, avoidTags, likeTags, secretWords });
}

export async function parseConstraints(text: string, chat: ChatCall | null): Promise<{ constraints: Constraints; via: "model" | "rules" }> {
  const rules = heuristic(text);
  if (!chat) return { constraints: rules, via: "rules" };
  try {
    const raw = await chat([
      {
        role: "system",
        content: [
          "Extract a person's private constraints for a group outing from what they said. Reply only with JSON:",
          '{"budget": number (naira per person, 0 if unknown), "dates": [subset of ' + JSON.stringify(DATES) + "],",
          ' "avoidTags": [subset of ' + JSON.stringify(TAGS) + '], "likeTags": {tag: weight from -3 to 3},',
          ' "secretWords": [names of people or private reasons they mention that should stay private]}',
          "Dates: include every date they did not rule out. 40k means 40000.",
        ].join("\n"),
      },
      { role: "user", content: text },
    ], { json: true, temperature: 0 });
    const m = raw.match(/\{[\s\S]*\}/);
    const model = clampConstraints(JSON.parse(m ? m[0] : raw));
    // Numbers and dates are checked against the rules: a small model is not trusted with money.
    if (rules.budget && model.budget !== rules.budget) model.budget = rules.budget;
    if (!model.dates.length || rules.dates.length < DATES.length) model.dates = rules.dates;
    for (const w of rules.secretWords) if (!model.secretWords.includes(w)) model.secretWords.push(w);
    for (const t of rules.avoidTags) if (!model.avoidTags.includes(t)) model.avoidTags.push(t);
    for (const t of model.avoidTags) delete model.likeTags[t];
    return { constraints: model, via: "model" };
  } catch {
    return { constraints: rules, via: "rules" };
  }
}

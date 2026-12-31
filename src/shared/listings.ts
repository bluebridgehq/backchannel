import type { Listing } from "./types.ts";

/** Features a listing can have. Owners prefer, dislike or rule out these, and areas. */
export const FEATURES = ["garden", "balcony", "near-tube", "near-train", "bills-included", "lift", "quiet", "new-build", "basement", "pets-ok"] as const;

/** The public search: what everyone agreed to look for. */
export type Search = { city: string; rooms: number; moveIn: string; people: number };

export const DEFAULT_SEARCH: Search = { city: "London", rooms: 3, moveIn: "1 February 2027", people: 3 };

/** Agents only answer about the same flat at shares at least this far apart. Smaller steps are how a budget gets mapped. */
export const MIN_STEP = 50;

export const makeListing = (id: string, title: string, area: string, rent: number, features: string[], people = 3): Listing => ({
  id,
  title,
  area,
  rent,
  share: Math.round(rent / people),
  features,
});

/** Three bed flats on the market, in the order the convener puts them on the table. */
export const LISTINGS: Listing[] = [
  makeListing("hackney-wick", "Warehouse conversion", "hackney", 3150, ["near-tube", "balcony", "new-build"]),
  makeListing("brixton-terrace", "Terrace with a garden", "brixton", 2550, ["garden", "near-tube"]),
  makeListing("croydon-newbuild", "New build with a lift", "croydon", 1980, ["new-build", "lift", "bills-included"]),
  makeListing("stratford-lower", "Lower ground flat", "stratford", 1890, ["basement", "near-tube", "bills-included"]),
  makeListing("walthamstow-maisonette", "Maisonette by the market", "walthamstow", 2070, ["garden", "near-tube", "quiet"]),
  makeListing("peckham-bakery", "Flat above a bakery", "peckham", 2100, ["near-train", "balcony"]),
  makeListing("shoreditch-top", "Top floor with a view", "shoreditch", 3300, ["near-tube", "balcony", "lift"]),
  makeListing("tottenham-lift", "Flat with a lift", "tottenham", 1950, ["near-tube", "lift", "quiet"]),
  makeListing("lewisham-garden", "Garden flat", "lewisham", 2190, ["garden", "near-train"]),
  makeListing("clapham-boxroom", "Two bed plus a box room", "clapham", 2850, ["near-tube", "pets-ok"]),
];

/** The next batch the convener puts on the table. */
export function nextBatch(all: Listing[], seen: Listing[], size = 4): Listing[] {
  const used = new Set(seen.map((l) => l.id));
  return all.filter((l) => !used.has(l.id)).slice(0, size);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const gbp = (n: number) => `£${n.toLocaleString("en-GB")}`;

/** How a listing reads to everyone. */
export const describeListing = (l: Listing): string =>
  `${l.title}, ${cap(l.area)}: ${gbp(l.rent)} a month (${gbp(l.share)} each)${l.features.length ? `, ${l.features.map((f) => f.replace(/-/g, " ")).join(", ")}` : ""}`;

export const shortListing = (l: Listing): string => `${cap(l.area)} ${l.title.toLowerCase()} at ${gbp(l.share)} each`;

export { gbp };

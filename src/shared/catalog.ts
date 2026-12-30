import type { Plan } from "./types.ts";

export const TAGS = ["beach", "boat", "food", "music", "club", "quiet", "outdoors", "culture", "games", "late", "family", "luxury", "cheap", "drive"] as const;

export const CATALOG: Plan[] = [
  { id: "tarkwa-day", title: "Tarkwa Bay day trip", place: "Tarkwa Bay", date: "2027-01-01", cost: 32000, tags: ["beach", "boat", "outdoors", "food"], blurb: "Boat from the jetty, a hired cabana, grilled fish, back before dark." },
  { id: "tarkwa-day-2", title: "Tarkwa Bay day trip", place: "Tarkwa Bay", date: "2027-01-02", cost: 30000, tags: ["beach", "boat", "outdoors", "food"], blurb: "Same trip the day after, smaller crowds." },
  { id: "elegushi-party", title: "Elegushi beach party", place: "Elegushi", date: "2026-12-31", cost: 45000, tags: ["beach", "music", "club", "late"], blurb: "Countdown on the sand, DJ sets until sunrise." },
  { id: "nike-art", title: "Nike Art Gallery and lunch", place: "Lekki", date: "2027-01-02", cost: 15000, tags: ["culture", "quiet", "food"], blurb: "Four floors of art, then amala nearby." },
  { id: "lekki-conservation", title: "Lekki Conservation Centre canopy walk", place: "Lekki", date: "2027-01-01", cost: 12000, tags: ["outdoors", "quiet", "family"], blurb: "The long canopy walkway, monkeys, a picnic." },
  { id: "suya-crawl", title: "Suya and small chops crawl", place: "Yaba", date: "2027-01-01", cost: 18000, tags: ["food", "cheap", "late"], blurb: "Three spots, one evening, everyone rates the suya." },
  { id: "board-games", title: "Board game afternoon", place: "Ikeja", date: "2027-01-01", cost: 8000, tags: ["games", "quiet", "cheap", "food"], blurb: "Cafe table, Monopoly Deal grudges, jollof." },
  { id: "landmark-brunch", title: "Landmark beach brunch", place: "Victoria Island", date: "2027-01-01", cost: 55000, tags: ["beach", "food", "luxury"], blurb: "Long brunch by the water, cocktails, cabana." },
  { id: "club-quilox", title: "Club night on the Island", place: "Victoria Island", date: "2027-01-01", cost: 70000, tags: ["club", "music", "late", "luxury"], blurb: "Tables, bottles, no sleep." },
  { id: "badagry-drive", title: "Badagry history road trip", place: "Badagry", date: "2027-01-02", cost: 28000, tags: ["culture", "drive", "outdoors"], blurb: "Slave route museum, Point of No Return, beach on the way back." },
  { id: "freedom-park", title: "Freedom Park live music", place: "Lagos Island", date: "2027-01-01", cost: 14000, tags: ["music", "culture", "food"], blurb: "Open air stage, food stalls, an easy evening." },
  { id: "ilashe-overnight", title: "Ilashe beach overnight", place: "Ilashe", date: "2027-01-01", cost: 85000, tags: ["beach", "boat", "luxury", "quiet"], blurb: "Private beach house for the night." },
  { id: "cinema-night", title: "Cinema and shawarma", place: "Lekki", date: "2027-01-03", cost: 11000, tags: ["cheap", "food", "late"], blurb: "Whatever is showing, then shawarma in the car park." },
  { id: "kayak-lagoon", title: "Kayaking on the lagoon", place: "Lekki", date: "2027-01-02", cost: 25000, tags: ["boat", "outdoors"], blurb: "Two hours on the water with a guide." },
  { id: "family-lunch", title: "Big family style lunch at home", place: "Surulere", date: "2027-01-01", cost: 10000, tags: ["food", "family", "quiet", "cheap"], blurb: "Everyone brings one dish." },
  { id: "omu-resort", title: "Omu Resort day out", place: "Lekki-Epe", date: "2027-01-03", cost: 38000, tags: ["outdoors", "family", "games"], blurb: "Zoo, rides, horse riding." },
];

export const byId = (plans: Plan[], id: string): Plan | undefined => plans.find((p) => p.id === id);

export const naira = (n: number): string => "₦" + n.toLocaleString("en-NG");

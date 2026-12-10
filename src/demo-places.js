// Built-in demo listings, used only when GOOGLE_PLACES_API_KEY is not set.
// Every business in data/demo-businesses.json is fictional (invented names,
// reserved 555-01xx phone numbers). As soon as a Google key is configured,
// search goes to Google Places and this module is not used.
import { readFileSync } from "node:fs";
import path from "node:path";
import { paths } from "./config.js";

const data = JSON.parse(readFileSync(path.join(paths.root, "data", "demo-businesses.json"), "utf8"));
export const demoBusinesses = data.businesses;
export const demoServices = data.services;

// Words a caller might use, mapped to the demo service keys.
const SERVICE_WORDS = {
  plumber: ["plumb", "pipe", "drain", "water heater", "toilet", "sewer", "faucet", "clog", "sump", "leak under", "sink"],
  roofing: ["roof", "shingle", "hail", "storm damage"],
  electrician: ["electric", "wiring", "outlet", "breaker", "panel", "light fixture", "ev charger", "generator"],
  hvac: ["hvac", "heating", "cooling", "furnace", "air condition", "a/c", "ac", "ac unit", "heat pump", "thermostat", "duct"],
  landscaping: ["landscap", "lawn", "mow", "mulch", "yard", "patio"],
  pest_control: ["pest", "extermin", "termite", "ant", "mice", "mouse", "rodent", "roach", "bed bug", "wasp", "spider"],
  cleaning: ["clean", "maid", "housekeep"],
  handyman: ["handyman", "handy man", "odd job", "drywall", "repair around", "fix"],
  painting: ["paint", "stain"],
  garage_door: ["garage"],
  appliance_repair: ["appliance", "washer", "dryer", "fridge", "refrigerator", "dishwasher", "oven", "stove"],
  tree_service: ["tree", "stump", "arborist", "limb"],
  gutters: ["gutter", "downspout"],
  flooring: ["floor", "carpet", "hardwood", "tile", "vinyl plank", "lvp"],
  pressure_washing: ["pressure wash", "power wash", "soft wash"],
  locksmith: ["lock", "key", "rekey"],
  water_damage: ["water damage", "flood", "restoration", "mold", "basement water"],
  windows: ["window", "patio door", "sliding door", "foggy glass"],
  pet_grooming: ["groom", "dog wash", "pet salon", "nail trim", "de-shed"],
};
// Checked first so "roof leak" is roofing and "pressure wash" isn't cleaning.
const PRIORITY = ["pet_grooming", "water_damage", "pressure_washing", "gutters", "garage_door", "windows", "roofing", "appliance_repair", "plumber", "hvac", "electrician", "tree_service", "pest_control", "landscaping", "painting", "flooring", "locksmith", "cleaning", "handyman"];

// Word-start match; a few short words must match whole ("ant" not in "want").
const STRICT = new Set(["ant", "ac", "a/c", "key", "fix", "sink"]);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const WORD_RE = Object.fromEntries(
  Object.entries(SERVICE_WORDS).map(([k, words]) => [
    k,
    words.map((w) => new RegExp(`\\b${escapeRe(w.trim())}${STRICT.has(w.trim()) ? "s?\\b" : ""}`, "i")),
  ]),
);

export function demoServiceKey(service = "", need = "") {
  const svc = String(service).toLowerCase().trim();
  if (demoServices.some((s) => s.key === svc)) return svc;
  // The stated service wins over words in the description.
  for (const text of [svc, `${svc} ${String(need).toLowerCase()}`]) {
    for (const key of PRIORITY) {
      if (WORD_RE[key].some((re) => re.test(text))) return key;
    }
  }
  return null;
}

export const CITIES = Array.from(new Set(demoBusinesses.flatMap((b) => b.service_cities)));
const ZIP_CITY = {
  46032: "Carmel", 46033: "Carmel", 46280: "Carmel", 46290: "Carmel", 46082: "Carmel",
  46037: "Fishers", 46038: "Fishers", 46040: "Fishers", 46256: "Fishers",
  46060: "Noblesville", 46062: "Noblesville", 46074: "Westfield", 46077: "Zionsville",
  46142: "Greenwood", 46143: "Greenwood", 46184: "Greenwood", 46131: "Franklin",
  46123: "Avon", 46168: "Plainfield", 46112: "Brownsburg", 46122: "Danville",
  46216: "Lawrence", 46226: "Lawrence", 46235: "Lawrence", 46236: "Lawrence",
  46140: "Greenfield", 46052: "Lebanon", 46075: "Whitestown", 46158: "Mooresville",
  46151: "Martinsville", 46176: "Shelbyville", 46107: "Beech Grove", 46224: "Speedway",
  46011: "Anderson", 46012: "Anderson", 46013: "Anderson", 46016: "Anderson", 46017: "Anderson",
};

/**
 * Find a place the person mentioned. Unlike demoCity(), returns null when no
 * place is mentioned at all, and { outside: name } for a place we don't cover.
 */
export function findLocation(text = "") {
  const t = String(text);
  const low = t.toLowerCase();
  const zip = low.match(/\b(\d{5})\b/)?.[1];
  if (zip) {
    const city = ZIP_CITY[zip] || (/^46[0-2]/.test(zip) ? "Indianapolis" : null);
    return city ? { city, label: `${city} (${zip})` } : { outside: zip };
  }
  const city = [...CITIES]
    .sort((a, b) => b.length - a.length)
    .find((c) => new RegExp(`\\b${escapeRe(c.toLowerCase())}\\b`).test(low));
  if (city) return { city, label: city };
  if (/\bindy\b/.test(low)) return { city: "Indianapolis", label: "Indianapolis" };
  const other = t.match(/\b(?:in|near|around|from)\s+([A-Z][a-zA-Z]+(?:[ ,]+[A-Z][a-zA-Z]+)?)/);
  if (other) return { outside: other[1].replace(/,?\s*(IN|Indiana)$/, "").trim() };
  return null;
}

/** Resolve a city name or ZIP to one of the demo cities. null = outside the demo area. */
export function demoCity(location = "") {
  const loc = String(location).toLowerCase();
  if (!loc.trim()) return "Indianapolis";
  const zip = loc.match(/\b(\d{5})\b/)?.[1];
  if (zip) {
    if (ZIP_CITY[zip]) return ZIP_CITY[zip];
    if (/^46[0-2]/.test(zip)) return "Indianapolis";
  }
  // Longest name first so "Beech Grove" wins over a shorter match.
  const city = [...CITIES].sort((a, b) => b.length - a.length).find((c) => loc.includes(c.toLowerCase()));
  if (city) return city;
  if (/\bindy\b/.test(loc)) return "Indianapolis";
  return null;
}

function toPlace(b, city) {
  return {
    place_id: b.id,
    name: b.name,
    category: b.category,
    address: b.address,
    phone: b.phone,
    website: null,
    maps_url: null,
    rating: b.rating,
    reviews: b.reviews,
    open_now: b.emergency ? true : null,
    status: "OPERATIONAL",
    hours: b.hours,
    description: b.description,
    years_in_business: b.years_in_business,
    emergency: Boolean(b.emergency),
    serves_your_city: b.service_cities.includes(city),
    demo: true,
  };
}

/**
 * Search the built-in demo listings. Same result shape as searchPlaces().
 * Returns businesses for the service that serve the caller's city; if fewer
 * than three, tops up with others from the same service nearby.
 */
export function searchDemo(service, location, { need = "", limit = 10, score } = {}) {
  const key = demoServiceKey(service, need);
  const city = demoCity(location);
  if (!key) return { results: [], city, service_key: null, outside_area: city === null };
  if (!city) return { results: [], city: null, service_key: key, outside_area: true };

  const byScore = (a, b) => (score ? score(b) - score(a) : b.rating - a.rating);
  const ofService = demoBusinesses.filter((b) => b.service === key);
  let list = ofService.filter((b) => b.service_cities.includes(city)).map((b) => toPlace(b, city));
  list.sort(byScore);
  if (list.length < 3) {
    const extra = ofService
      .filter((b) => !b.service_cities.includes(city))
      .map((b) => toPlace(b, city))
      .sort(byScore)
      .slice(0, 3 - list.length);
    list = list.concat(extra);
  }
  return { results: list.slice(0, limit), city, service_key: key, outside_area: false };
}

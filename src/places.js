// Google Places API (New) Text Search, limited to the demo area.
// Docs: https://developers.google.com/maps/documentation/places/web-service/text-search
import { config } from "./config.js";

const FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.shortFormattedAddress",
  "places.nationalPhoneNumber",
  "places.websiteUri",
  "places.googleMapsUri",
  "places.rating",
  "places.userRatingCount",
  "places.businessStatus",
  "places.primaryTypeDisplayName",
  "places.currentOpeningHours.openNow",
].join(",");

const cache = new Map(); // query -> { at, results }
const usage = { day: "", count: 0 };

function today() {
  return new Date().toISOString().slice(0, 10);
}

export function placesUsage() {
  if (usage.day !== today()) return { day: today(), count: 0, limit: config.google.dailyLimit };
  return { ...usage, limit: config.google.dailyLimit };
}

// Bayesian average: a 5.0 with 3 reviews should not beat a 4.8 with 400.
const PRIOR_MEAN = 4.3;
const PRIOR_WEIGHT = 25;
export function score(place) {
  const r = place.rating ?? 0;
  const n = place.reviews ?? 0;
  if (!n) return 0;
  return (n / (n + PRIOR_WEIGHT)) * r + (PRIOR_WEIGHT / (n + PRIOR_WEIGHT)) * PRIOR_MEAN;
}

function normalize(p) {
  return {
    place_id: p.id,
    name: p.displayName?.text ?? "Unknown",
    category: p.primaryTypeDisplayName?.text ?? null,
    address: p.shortFormattedAddress || p.formattedAddress || null,
    phone: p.nationalPhoneNumber ?? null,
    website: p.websiteUri ?? null,
    maps_url: p.googleMapsUri ?? null,
    rating: p.rating ?? null,
    reviews: p.userRatingCount ?? 0,
    open_now: p.currentOpeningHours?.openNow ?? null,
    status: p.businessStatus ?? null,
  };
}

/**
 * Search real businesses. Returns normalized places sorted by our score.
 * @param {string} service e.g. "plumber", "roofing contractor"
 * @param {string} location e.g. "Carmel, IN" or a ZIP
 */
export async function searchPlaces(service, location, { limit = 10 } = {}) {
  const where = location?.trim() || config.google.defaultCity;
  const textQuery = `${service} in ${where}`;
  const key = textQuery.toLowerCase();

  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < config.google.cacheMinutes * 60_000) {
    return { results: hit.results.slice(0, limit), cached: true };
  }

  if (!config.google.apiKey) {
    throw new Error("GOOGLE_PLACES_API_KEY is not set on the server.");
  }

  if (usage.day !== today()) {
    usage.day = today();
    usage.count = 0;
  }
  if (usage.count >= config.google.dailyLimit) {
    throw new Error("Daily search limit reached for the demo. Try again tomorrow.");
  }
  usage.count += 1;

  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": config.google.apiKey,
      "X-Goog-FieldMask": FIELD_MASK,
    },
    body: JSON.stringify({
      textQuery,
      pageSize: 20,
      locationRestriction: { rectangle: config.google.area },
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Google Places error ${res.status}: ${text.slice(0, 300)}`);
  }

  const data = await res.json();
  const results = (data.places ?? [])
    .map(normalize)
    .filter((p) => p.status !== "CLOSED_PERMANENTLY" && p.status !== "CLOSED_TEMPORARILY")
    .sort((a, b) => score(b) - score(a));

  cache.set(key, { at: Date.now(), results });
  return { results: results.slice(0, limit), cached: false };
}

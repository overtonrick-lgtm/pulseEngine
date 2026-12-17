// Google Places API (New): Text Search, Place Details and Place Photos,
// anywhere in the United States.
// Docs: https://developers.google.com/maps/documentation/places/web-service/op-overview
// The API key stays on the server: photos are served through /api/photo.
import { config } from "./config.js";
import * as kv from "./kv.js";

const API = "https://places.googleapis.com/v1";

const SEARCH_FIELDS = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.shortFormattedAddress",
  "places.addressComponents",
  "places.location",
  "places.nationalPhoneNumber",
  "places.websiteUri",
  "places.googleMapsUri",
  "places.rating",
  "places.userRatingCount",
  "places.businessStatus",
  "places.primaryTypeDisplayName",
  "places.types",
  "places.priceLevel",
  "places.editorialSummary",
  "places.currentOpeningHours.openNow",
  "places.regularOpeningHours.weekdayDescriptions",
  "places.photos",
].join(",");

const DETAIL_FIELDS = [
  "id",
  "displayName",
  "formattedAddress",
  "shortFormattedAddress",
  "addressComponents",
  "location",
  "nationalPhoneNumber",
  "internationalPhoneNumber",
  "websiteUri",
  "googleMapsUri",
  "rating",
  "userRatingCount",
  "businessStatus",
  "primaryTypeDisplayName",
  "types",
  "priceLevel",
  "editorialSummary",
  "currentOpeningHours.openNow",
  "regularOpeningHours.weekdayDescriptions",
  "photos",
  "reviews",
  "accessibilityOptions",
  "paymentOptions",
  "parkingOptions",
].join(",");

const searchCache = new Map(); // query -> { at, results }
const detailCache = new Map(); // place id -> { at, place }
const photoCache = new Map(); // photo name -> { at, uri }

function today() {
  return new Date().toISOString().slice(0, 10);
}

export function placesConfigured() {
  return Boolean(config.google.apiKey);
}

const month = () => today().slice(0, 7);

/** Google calls made today and this month, against the caps. */
export async function placesUsage() {
  const [day, mon] = await Promise.all([kv.count(`places:day:${today()}`), kv.count(`places:month:${month()}`)]).catch(() => [0, 0]);
  return { day: today(), count: day, limit: config.google.dailyLimit, month: month(), month_count: mon, month_limit: config.google.monthlyLimit };
}

// Every billable Google call goes through here. The caps are shared by all
// server instances (kv.js), so they hold on Vercel too.
async function spend() {
  if (!config.google.apiKey) throw new Error("GOOGLE_PLACES_API_KEY is not set on the server.");
  const [day, mon] = await Promise.all([kv.count(`places:day:${today()}`), kv.count(`places:month:${month()}`)]);
  if (day >= config.google.dailyLimit || mon >= config.google.monthlyLimit) {
    throw new Error("The search limit has been reached for now. Please try again later.");
  }
  await Promise.all([kv.incr(`places:day:${today()}`, 2 * 86400), kv.incr(`places:month:${month()}`, 32 * 86400)]);
}

function cached(map, key, minutes) {
  const hit = map.get(key);
  if (hit && Date.now() - hit.at < minutes * 60_000) return hit;
  return null;
}

function remember(map, key, value, max = 3000) {
  map.set(key, { at: Date.now(), ...value });
  if (map.size > max) map.delete(map.keys().next().value);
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

const PRICE = {
  PRICE_LEVEL_FREE: "Free",
  PRICE_LEVEL_INEXPENSIVE: "$",
  PRICE_LEVEL_MODERATE: "$$",
  PRICE_LEVEL_EXPENSIVE: "$$$",
  PRICE_LEVEL_VERY_EXPENSIVE: "$$$$",
};

function part(components, type, short = false) {
  const c = (components || []).find((x) => x.types?.includes(type));
  return c ? (short ? c.shortText : c.longText) : null;
}

/** A photo reference the browser can load through /api/photo. */
export function photoPath(name, width = 640) {
  return name ? `/api/photo?ref=${encodeURIComponent(name)}&w=${width}` : null;
}

// "Monday: 8:00 AM – 5:00 PM" for today, in the business's own week order.
function todayHours(lines) {
  if (!lines?.length) return null;
  const day = new Date().toLocaleDateString("en-US", { weekday: "long" });
  const line = lines.find((l) => l.startsWith(day));
  return line ? line.replace(/^[A-Za-z]+:\s*/, "Today: ") : null;
}

function normalize(p) {
  const city = part(p.addressComponents, "locality") || part(p.addressComponents, "postal_town") || part(p.addressComponents, "sublocality");
  const state = part(p.addressComponents, "administrative_area_level_1", true);
  return {
    place_id: p.id,
    name: p.displayName?.text ?? "Unknown",
    category: p.primaryTypeDisplayName?.text ?? null,
    address: p.formattedAddress?.replace(/, USA$/, "") || p.shortFormattedAddress || null,
    city: city ? `${city}${state ? `, ${state}` : ""}` : null,
    state: state || null,
    zip: part(p.addressComponents, "postal_code"),
    lat: p.location?.latitude ?? null,
    lng: p.location?.longitude ?? null,
    phone: p.nationalPhoneNumber ?? null,
    website: p.websiteUri ?? null,
    maps_url: p.googleMapsUri ?? null,
    rating: p.rating ?? null,
    reviews: p.userRatingCount ?? 0,
    price_level: PRICE[p.priceLevel] || null,
    description: p.editorialSummary?.text || "",
    open_now: p.currentOpeningHours?.openNow ?? null,
    hours: todayHours(p.regularOpeningHours?.weekdayDescriptions),
    weekly_hours: p.regularOpeningHours?.weekdayDescriptions || [],
    photo: photoPath(p.photos?.[0]?.name),
    status: p.businessStatus ?? null,
    types: p.types || [],
  };
}

async function google(url, { method = "GET", fields, body } = {}) {
  await spend();
  const res = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": config.google.apiKey,
      ...(fields ? { "X-Goog-FieldMask": fields } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Google Places error ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json();
}

/**
 * Search real businesses anywhere in the US.
 * @param {string} term e.g. "plumber", "roofing contractor", "dentist"
 * @param {{location?: string, lat?: number, lng?: number, limit?: number}} opts
 *   location: "Austin, TX", "Denver" or a ZIP. lat/lng: the person's position ("near me").
 */
export async function searchPlaces(term, { location = "", lat = null, lng = null, limit = 20 } = {}) {
  const where = String(location || "").trim();
  const near = Number.isFinite(lat) && Number.isFinite(lng);
  if (!where && !near) throw new Error("A city, ZIP code or location is needed to search.");
  const textQuery = where ? `${term} in ${where}` : `${term}`;
  const key = `${textQuery.toLowerCase()}|${near ? `${lat.toFixed(2)},${lng.toFixed(2)}` : ""}`;

  const hit = cached(searchCache, key, config.google.cacheMinutes);
  if (hit) return { results: hit.results.slice(0, limit), cached: true };

  const body = { textQuery, pageSize: 20, regionCode: "US", languageCode: "en" };
  if (near && !where) {
    body.locationBias = { circle: { center: { latitude: lat, longitude: lng }, radius: 25000 } };
  }
  const data = await google(`${API}/places:searchText`, { method: "POST", fields: SEARCH_FIELDS, body });
  const results = (data.places ?? [])
    .map(normalize)
    .filter((p) => p.status !== "CLOSED_PERMANENTLY" && p.status !== "CLOSED_TEMPORARILY")
    .sort((a, b) => score(b) - score(a));

  remember(searchCache, key, { results });
  for (const r of results) remember(detailCache, `lite:${r.place_id}`, { place: r });
  return { results: results.slice(0, limit), cached: false };
}

/** Google place ids look like "ChIJ…"; ours are "kai-…" or "demo-…". */
export function isGooglePlaceId(id) {
  return /^[A-Za-z0-9_-]{20,}$/.test(String(id || "")) && !/^(kai|demo|partner)-/.test(id);
}

/** Everything Google has on one business, for its profile page. Cached 6 hours. */
export async function placeDetails(id) {
  if (!isGooglePlaceId(id)) return null;
  const hit = cached(detailCache, id, 360);
  if (hit) return hit.place;
  const p = await google(`${API}/places/${encodeURIComponent(id)}?languageCode=en`, { fields: DETAIL_FIELDS });
  const place = {
    ...normalize(p),
    phone_international: p.internationalPhoneNumber ?? null,
    photos: (p.photos || []).slice(0, 8).map((ph) => ({
      url: photoPath(ph.name, 900),
      thumb: photoPath(ph.name, 400),
      credit: ph.authorAttributions?.[0]?.displayName || null,
      credit_url: ph.authorAttributions?.[0]?.uri || null,
    })),
    review_list: (p.reviews || []).slice(0, 5).map((r) => ({
      author: r.authorAttribution?.displayName || "Google user",
      author_url: r.authorAttribution?.uri || null,
      rating: r.rating ?? null,
      when: r.relativePublishTimeDescription || "",
      text: r.text?.text || r.originalText?.text || "",
    })),
    accessibility: Object.entries(p.accessibilityOptions || {})
      .filter(([, v]) => v === true)
      .map(([k]) => k.replace(/([A-Z])/g, " $1").toLowerCase().replace(/^wheelchair/, "Wheelchair")),
    payments: Object.entries(p.paymentOptions || {})
      .filter(([, v]) => v === true)
      .map(([k]) => ({ acceptsCreditCards: "Credit cards", acceptsDebitCards: "Debit cards", acceptsCashOnly: "Cash only", acceptsNfc: "Tap to pay (NFC)" })[k] || k),
    parking: Object.entries(p.parkingOptions || {})
      .filter(([, v]) => v === true)
      .map(([k]) => k.replace(/([A-Z])/g, " $1").toLowerCase()),
  };
  remember(detailCache, id, { place });
  return place;
}

/** Search result seen earlier (no API call). */
export function cachedPlace(id) {
  return detailCache.get(id)?.place || detailCache.get(`lite:${id}`)?.place || null;
}

/** Short-lived Google photo URL (no API key in it) for a photo name. Cached 12 hours. */
export async function photoUri(name, width = 640) {
  if (!/^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/.test(String(name || ""))) return null;
  const w = Math.min(Math.max(Number(width) || 640, 100), 1600);
  const key = `${name}|${w}`;
  const hit = cached(photoCache, key, 720);
  if (hit) return hit.uri;
  const data = await google(`${API}/${name}/media?maxWidthPx=${w}&skipHttpRedirect=true`);
  if (!data.photoUri) return null;
  remember(photoCache, key, { uri: data.photoUri }, 5000);
  return data.photoUri;
}

// Search used by the website's conversational KAI: wraps searchBusinesses()
// with the follow-up refinements a person asks for (sort, open now, KAI Pulse
// businesses only, more results) and turns results into display cards.
import { producers, ghlWidgetsFor } from "./config.js";
import { searchBusinesses } from "./tools.js";
import { demoServices, demoBusinesses } from "./demo-places.js";
import { placeDetails, cachedPlace, isGooglePlaceId, placesConfigured } from "./places.js";

export const PAGE_SIZE = 4;

// Businesses seen in recent results, so /business/:id works for Google
// results too (they are not in the demo data). Capped to stay small.
const seen = new Map();
function remember(card) {
  seen.set(card.id, card);
  if (seen.size > 2000) seen.delete(seen.keys().next().value);
}

export function serviceLabel(key) {
  return demoServices.find((s) => s.key === key)?.label || (key ? key[0].toUpperCase() + key.slice(1) : "");
}

function cityOf(o) {
  if (o.city) return o.city;
  const parts = String(o.address || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (parts.length >= 3) return `${parts.at(-2)}, ${parts.at(-1).split(" ")[0]}`;
  return parts.at(-2) || parts[0] || "";
}

function toCard(o) {
  const producer = o.producer_id ? producers.find((p) => p.id === o.producer_id) : null;
  const card = {
    id: producer ? producer.id : o.place_id,
    name: o.name,
    category: o.category || "",
    city: cityOf(o),
    address: o.address || "",
    phone: o.phone || null,
    website: o.website || null,
    maps_url: o.maps_url || null,
    rating: o.rating ?? null,
    reviews: o.reviews ?? 0,
    hours: o.hours || null,
    open_now: o.open_now ?? null,
    emergency: Boolean(o.emergency || producer?.emergency),
    description: o.description || "",
    photo: o.photo || null,
    price_level: o.price_level || null,
    lat: o.lat ?? null,
    lng: o.lng ?? null,
    years_in_business: o.years_in_business ?? producer?.years_in_business ?? null,
    member: Boolean(producer),
    agent_name: producer?.agent_name || null,
    demo: Boolean(o.demo),
  };
  remember(card);
  return card;
}

/**
 * Run a search with refinements.
 * q = { service, location, need, sort: "best"|"rating"|"reviews", open_now, members_only, page }
 */
export async function runSearch(q) {
  // q.service is already a service key, so no free text is passed (it could
  // pull in a partner from another trade, e.g. "water heater" for HVAC).
  const out = await searchBusinesses({ service: q.service, location: q.location, lat: q.lat, lng: q.lng, limit: 40 });
  let cards = out.options.map(toCard);
  if (q.open_now) cards = cards.filter((c) => c.emergency || c.open_now === true);
  if (q.members_only) cards = cards.filter((c) => c.member);
  if (q.sort === "rating") cards.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.reviews - a.reviews);
  if (q.sort === "reviews") cards.sort((a, b) => b.reviews - a.reviews);
  const page = Math.max(1, Number(q.page) || 1);
  const shown = cards.slice(0, page * PAGE_SIZE);
  return {
    service_key: out.service,
    service_label: serviceLabel(out.service || q.service),
    location: q.location || q.location_label || "",
    total: cards.length,
    cards: shown,
    has_more: cards.length > shown.length,
    members_in_results: cards.filter((c) => c.member).length,
    filters: { sort: q.sort || "best", open_now: Boolean(q.open_now), members_only: Boolean(q.members_only) },
    demo: out.demo,
    source: out.source,
    error: out.search_error,
  };
}

/** A business for the profile page: a KAI Pulse member or any listed business. */
export async function getBusiness(id) {
  const producer = producers.find((p) => p.id === id);
  if (producer) {
    return {
      id: producer.id,
      member: true,
      name: producer.name,
      category: producer.category || serviceLabel(producer.service),
      service: producer.service,
      city: producer.city || producer.service_area[0],
      address: `${producer.city || producer.service_area[0]}, IN`,
      phone: producer.phone || producer.demo_phone || null,
      website: producer.website || null,
      rating: producer.demo_rating ?? null,
      reviews: producer.demo_reviews ?? 0,
      hours: producer.demo_hours || null,
      emergency: Boolean(producer.emergency),
      years_in_business: producer.years_in_business ?? null,
      tagline: producer.tagline || "",
      about: producer.about || producer.description,
      services: producer.services || [],
      prices: producer.prices || [],
      faqs: producer.faqs || [],
      service_area: producer.service_area,
      agent_name: producer.agent_name,
      ghl: ghlWidgetsFor(producer),
      demo: true,
    };
  }
  const b = demoBusinesses.find((x) => x.id === id);
  if (b) {
    return {
      id: b.id,
      member: false,
      name: b.name,
      category: b.category,
      service: b.service,
      city: b.city,
      address: b.address,
      phone: b.phone,
      website: null,
      rating: b.rating,
      reviews: b.reviews,
      hours: b.hours,
      emergency: Boolean(b.emergency),
      years_in_business: b.years_in_business,
      about: b.description,
      services: [],
      service_area: b.service_cities,
      demo: true,
    };
  }
  if (isGooglePlaceId(id) && placesConfigured()) {
    let p = null;
    try {
      p = await placeDetails(id);
    } catch (err) {
      console.error("[profile] details failed:", err.message);
      p = cachedPlace(id);
    }
    if (p) {
      return {
        id,
        member: false,
        source: "google",
        name: p.name,
        category: p.category,
        city: p.city,
        address: p.address,
        phone: p.phone,
        website: p.website,
        maps_url: p.maps_url,
        rating: p.rating,
        reviews: p.reviews,
        price_level: p.price_level,
        hours: p.hours,
        weekly_hours: p.weekly_hours,
        open_now: p.open_now,
        about: p.description,
        photo: p.photo,
        photos: p.photos || [],
        review_list: p.review_list || [],
        accessibility: p.accessibility || [],
        payments: p.payments || [],
        parking: p.parking || [],
        lat: p.lat,
        lng: p.lng,
        services: [],
        service_area: [],
      };
    }
  }
  const c = seen.get(id);
  return c ? { ...c, about: c.description, services: [], service_area: [] } : null;
}

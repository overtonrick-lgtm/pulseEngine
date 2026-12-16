// Live mode (Google Places + Gemini) with both APIs mocked.
// Run: npm test
import assert from "node:assert/strict";

process.env.PORT = "3996";
process.env.GOOGLE_PLACES_API_KEY = "test-google-key";
process.env.GEMINI_API_KEY = "test-gemini-key";
process.env.GEMINI_MODEL = "gemini-missing-model";
process.env.GEMINI_FALLBACK_MODEL = "gemini-test";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.GHL_PRIVATE_TOKEN;

const PLACE = (id, name, rating, n, extra = {}) => ({
  id,
  displayName: { text: name },
  formattedAddress: `1 Main St, Austin, TX 78701, USA`,
  addressComponents: [
    { longText: "Austin", shortText: "Austin", types: ["locality"] },
    { longText: "Texas", shortText: "TX", types: ["administrative_area_level_1"] },
    { longText: "78701", shortText: "78701", types: ["postal_code"] },
  ],
  location: { latitude: 30.27, longitude: -97.74 },
  rating,
  userRatingCount: n,
  nationalPhoneNumber: "(512) 555-2000",
  businessStatus: "OPERATIONAL",
  primaryTypeDisplayName: { text: "Dentist" },
  photos: [{ name: `places/${id}/photos/AbC123` }],
  regularOpeningHours: { weekdayDescriptions: ["Monday: 8:00 AM – 5:00 PM", "Tuesday: 8:00 AM – 5:00 PM", "Wednesday: 8:00 AM – 5:00 PM", "Thursday: 8:00 AM – 5:00 PM", "Friday: 8:00 AM – 5:00 PM", "Saturday: Closed", "Sunday: Closed"] },
  ...extra,
});

const calls = { places: [], details: 0, photos: 0, gemini: [] };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u === "https://places.googleapis.com/v1/places:searchText") {
    calls.places.push(JSON.parse(init.body));
    return Response.json({
      places: [
        PLACE("ChIJaaaaaaaaaaaaaaaaaaaa01", "Smile Austin Dental", 4.9, 812, { editorialSummary: { text: "Family dentistry with same-day crowns." } }),
        PLACE("ChIJaaaaaaaaaaaaaaaaaaaa02", "Five Star Teeth", 5, 4),
        PLACE("ChIJaaaaaaaaaaaaaaaaaaaa03", "Downtown Dental", 4.6, 240),
      ],
    });
  }
  if (u.includes("/media?")) {
    calls.photos++;
    return Response.json({ photoUri: "https://lh3.googleusercontent.com/test-photo" });
  }
  if (u.startsWith("https://places.googleapis.com/v1/places/")) {
    calls.details++;
    return Response.json(
      PLACE("ChIJaaaaaaaaaaaaaaaaaaaa01", "Smile Austin Dental", 4.9, 812, {
        websiteUri: "https://smile.example",
        reviews: [{ rating: 5, text: { text: "Great with kids." }, authorAttribution: { displayName: "Pat" }, relativePublishTimeDescription: "a week ago" }],
        paymentOptions: { acceptsCreditCards: true },
        accessibilityOptions: { wheelchairAccessibleEntrance: true },
      }),
    );
  }
  if (u.startsWith("https://generativelanguage.googleapis.com/")) {
    const model = decodeURIComponent(u.split("/models/")[1].split(":")[0]);
    const body = JSON.parse(init.body);
    calls.gemini.push({ model, body });
    assert.equal(init.headers["x-goog-api-key"], "test-gemini-key");
    if (model === "gemini-missing-model") return Response.json({ error: { message: "not found" } }, { status: 404 });
    const last = body.contents.at(-1);
    if (body.tools && last.parts[0].text) {
      // First round: ask for a search, with a thought signature that must come back.
      return Response.json({
        candidates: [{
          content: { role: "model", parts: [{ functionCall: { name: "search_businesses", args: { service: "dentist", location: "Austin, TX", sort: "best" } }, thoughtSignature: "sig-1" }] },
          finishReason: "STOP",
        }],
      });
    }
    if (last.parts[0].functionResponse) {
      const prev = body.contents.at(-2);
      assert.equal(prev.parts[0].thoughtSignature, "sig-1", "thought signature sent back");
      const results = last.parts[0].functionResponse.response.results;
      return Response.json({
        candidates: [{ content: { role: "model", parts: [{ text: `I found ${results.length} dentists in Austin. ${results[0].name} stands out with ${results[0].reviews} reviews.` }] }, finishReason: "STOP" }],
      });
    }
    // Business KAI (no tools)
    return Response.json({ candidates: [{ content: { role: "model", parts: [{ text: "Drain cleaning typically costs $150 to $300, final price after inspection." }] }, finishReason: "STOP" }] });
  }
  return realFetch(url, init);
};

const { kaiChat, kaiEngineName } = await import("../src/kai-engine.js");
const { searchBusinesses } = await import("../src/tools.js");
const { getBusiness } = await import("../src/kai-search.js");

assert.equal(kaiEngineName(), "gemini");

// Nationwide search, any business type
let d = await searchBusinesses({ service: "dentist", location: "Austin, TX", limit: 5 });
assert.equal(calls.places[0].textQuery, "dentist in Austin, TX");
assert.equal(calls.places[0].regionCode, "US");
assert.ok(!calls.places[0].locationRestriction);
assert.equal(d.options[0].name, "Smile Austin Dental", "812 reviews beat 4 reviews");
assert.equal(d.options[0].city, "Austin, TX");
assert.match(d.options[0].photo, /^\/api\/photo\?ref=places%2F/);
assert.equal(d.coverage_area, "the United States");
console.log("✓ nationwide Google search (dentist / Austin, TX)");

// "near me" with the browser's position
d = await searchBusinesses({ service: "plumber", location: "", lat: 39.77, lng: -86.16 });
const near = calls.places.at(-1);
assert.equal(near.textQuery, "plumber");
assert.equal(near.locationBias.circle.center.latitude, 39.77);
console.log("✓ near me uses the browser's location");

// Gemini runs the tool loop, falls back from a missing model, cards come from our search
const r = await kaiChat({ message: "I need a dentist in Austin TX", state: {} });
assert.equal(r.engine, "gemini");
assert.match(r.reply, /Smile Austin Dental/);
assert.ok(r.search.cards.length >= 1 && r.search.cards[0].photo);
assert.equal(r.state.location, "Austin, TX");
assert.equal(calls.gemini[0].model, "gemini-missing-model");
assert.ok(calls.gemini.slice(1).every((c) => c.model === "gemini-test"), "fallback model used");
const decl = calls.gemini[1].body.tools[0].functionDeclarations[0];
assert.equal(decl.name, "search_businesses");
assert.ok(!("additionalProperties" in decl.parameters), "Gemini schema has no additionalProperties");
console.log("✓ Gemini Ask KAI: tool loop, thought signatures, model fallback");

// Rules engine understands any service nationwide when AI is off
process.env.GEMINI_API_KEY = "";
const { config } = await import("../src/config.js");
config.gemini.apiKey = "";
const rr = await kaiChat({ message: "find a dentist in Austin, TX", state: {} });
assert.equal(rr.engine, "rules");
assert.equal(rr.state.service, "dentist");
assert.equal(rr.state.location, "Austin, TX");
assert.ok(rr.search.cards.length > 0);
const nm = await kaiChat({ message: "plumber near me", state: {} });
assert.equal(nm.need_location, true);
const nm2 = await kaiChat({ message: "plumber near me", state: { lat: 39.77, lng: -86.16 } });
assert.equal(nm2.state.location_label, "your location");
assert.ok(nm2.search.cards.length > 0);
config.gemini.apiKey = "test-gemini-key";
console.log("✓ rules engine: any service, any US city, near me");

// Rich profile from Place Details
const b = await getBusiness("ChIJaaaaaaaaaaaaaaaaaaaa01");
assert.equal(b.name, "Smile Austin Dental");
assert.equal(b.member, false);
assert.equal(b.website, "https://smile.example");
assert.equal(b.review_list[0].text, "Great with kids.");
assert.deepEqual(b.payments, ["Credit cards"]);
assert.equal(b.weekly_hours.length, 7);
assert.ok(b.photos.length === 1);
await getBusiness("ChIJaaaaaaaaaaaaaaaaaaaa01");
assert.equal(calls.details, 1, "details cached");
console.log("✓ business profile from Place Details (reviews, hours, payments, photos)");

// HTTP: photo proxy never exposes the key; Business KAI uses Gemini
await import("../src/server.js");
await new Promise((res) => setTimeout(res, 300));
const base = `http://localhost:${process.env.PORT}`;
const ph = await realFetch(`${base}/api/photo?ref=${encodeURIComponent("places/ChIJaaaaaaaaaaaaaaaaaaaa01/photos/AbC123")}&w=400`, { redirect: "manual" });
assert.equal(ph.status, 302);
assert.equal(ph.headers.get("location"), "https://lh3.googleusercontent.com/test-photo");
assert.ok(!ph.headers.get("location").includes("key"));
assert.equal((await realFetch(`${base}/api/photo?ref=../../etc`, { redirect: "manual" })).status, 404);
const prof = await (await realFetch(`${base}/api/business/ChIJaaaaaaaaaaaaaaaaaaaa01`)).json();
assert.equal(prof.business.review_list.length, 1);
const chat = await (await realFetch(`${base}/api/business/kai-demo-plumbing/chat`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ message: "How much is drain cleaning?" }),
})).json();
assert.equal(chat.engine, "gemini");
assert.match(chat.reply, /typically/);
const health = await (await realFetch(`${base}/health`)).json();
assert.equal(health.kai_engine, "gemini");
assert.equal(health.search_source, "google");
console.log("✓ photo proxy, profile API, Business KAI on Gemini, /health");

console.log("Live-mode tests passed");
process.exit(0);

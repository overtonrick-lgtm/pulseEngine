// V1 test: Ask KAI conversation, business profiles, Business KAI and lead
// requests. Demo listings, rule-based engine, GHL in dry run.
// Run: npm test
import assert from "node:assert/strict";

delete process.env.GOOGLE_PLACES_API_KEY;
delete process.env.GHL_PRIVATE_TOKEN;
delete process.env.ANTHROPIC_API_KEY;
process.env.PORT = "3997";
process.env.MCP_API_KEY = "";

const { kaiChat } = await import("../src/kai-engine.js");
const { getBusiness } = await import("../src/kai-search.js");
const { demoServiceKey } = await import("../src/demo-places.js");
const { parseLocation } = await import("../src/location.js");

// ---------- understanding ----------
assert.equal(demoServiceKey("Get a quote for new windows"), "windows");
assert.equal(demoServiceKey("Book a dog groomer"), "pet_grooming");
assert.equal(demoServiceKey("my roof is leaking"), "roofing");
assert.deepEqual(parseLocation("plumber near me"), { near_me: true });
assert.equal(parseLocation("roofer in Carmel").query, "Carmel");
assert.equal(parseLocation("46033").query, "46033");
assert.equal(parseLocation("windows in Anderson").query, "Anderson");
assert.equal(parseLocation("groomer in Chicago").query, "Chicago");
assert.equal(parseLocation("I need a dentist in Austin, TX please").query, "Austin, TX");
assert.equal(parseLocation("electrician in austin texas").query, "Austin, TX");
assert.equal(parseLocation("plumber in Brooklyn, New York").query, "Brooklyn, NY");
assert.equal(parseLocation("there's a leak in my kitchen"), null);
assert.equal(parseLocation("best tacos in san diego for lunch").query, "San Diego");
assert.equal(parseLocation("roofer near me in Denver").query, "Denver");
assert.equal(parseLocation("hvac 90210").query, "90210");
console.log("✓ service and location understanding");

// ---------- a conversation ----------
let st = {};
async function say(message) {
  const r = await kaiChat({ message, state: st });
  st = r.state;
  return r;
}
let r = await say("Find a plumber near me");
assert.equal(r.search, null, "asks for a location first");
assert.match(r.reply, /city or ZIP/i);

r = await say("Carmel");
assert.equal(r.engine, "rules");
assert.ok(r.search.cards.length > 0 && r.search.cards.length <= 4, "first page of cards");
assert.ok(r.search.total > r.search.cards.length, "more available");
assert.equal(r.search.has_more, true);
assert.ok(r.search.cards.some((c) => c.member && c.id === "kai-demo-plumbing") || r.search.members_in_results === 1);
assert.ok(r.suggestions.includes("Show me more"));
console.log("✓ plumber near me → Carmel:", r.search.total, "results");

r = await say("Show me more");
assert.equal(r.state.page, 2);
assert.ok(r.search.cards.length > 4);

r = await say("only KAI Pulse businesses");
assert.ok(r.search.cards.length >= 1);
assert.ok(r.search.cards.every((c) => c.member), "members only");

r = await say("what about Fishers?");
assert.equal(r.state.location, "Fishers");
assert.equal(r.state.members_only, true, "filters carry over to a new city");

r = await say("clear filters");
assert.equal(r.state.members_only, false);

r = await say("highest rated");
const ratings = r.search.cards.map((c) => c.rating);
assert.deepEqual(ratings, [...ratings].sort((a, b) => b - a), "sorted by rating");

r = await say("I need an electrician");
assert.equal(r.state.service, "electrician");
assert.equal(r.state.location, "Fishers", "keeps the location");
assert.equal(r.search.members_in_results, 0);
assert.match(r.reply, /call them directly/i);

r = await say("dog groomer in Chicago");
assert.equal(r.search, null);
assert.match(r.reply, /Central Indiana/i, "demo listings only cover Central Indiana");
console.log("✓ follow-ups: more, members only, city change, clear, highest rated, new service, outside area");

for (const [q, id] of [["Get a quote for new windows in Carmel", "kai-demo-windows"], ["Book a dog groomer in Indianapolis", "kai-demo-grooming"]]) {
  const x = await kaiChat({ message: q, state: {} });
  assert.ok(x.search.cards.some((c) => c.id === id && c.member), `${id} listed as a KAI Pulse business`);
}
console.log("✓ default shortcuts find the windows and grooming members");

// ---------- profiles ----------
const plumbing = await getBusiness("kai-demo-plumbing");
assert.equal(plumbing.member, true);
assert.ok(plumbing.services.length && plumbing.prices.length && plumbing.faqs.length);
const other = await getBusiness("demo-plumber-001");
assert.equal(other.member, false);
assert.equal(await getBusiness("nope"), null);
console.log("✓ business profiles");

// ---------- HTTP ----------
await import("../src/server.js");
const base = `http://localhost:${process.env.PORT}`;
const post = (p, body) =>
  fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (res) => ({
    status: res.status,
    body: await res.json(),
  }));

let res = await post("/api/kai/chat", { message: "roofer in Fishers", state: {}, history: [] });
assert.equal(res.status, 200);
assert.ok(res.body.search.cards.some((c) => c.id === "kai-demo-roofing"));
res = await post("/api/kai/chat", { message: "" });
assert.equal(res.status, 400);

let page = await fetch(`${base}/business/kai-demo-roofing`);
assert.equal(page.status, 200);
assert.match(await page.text(), /business\.js/);
for (const p of ["/", "/search", "/voice", "/test"]) assert.equal((await fetch(base + p)).status, 200, p);

const g = await fetch(`${base}/api/business/kai-demo-roofing`).then((x) => x.json());
assert.equal(g.business.member, true);
assert.match(g.kai.reply, /KAI Demo Roofing/);
assert.equal((await fetch(`${base}/api/business/missing`)).status, 404);

res = await post("/api/business/kai-demo-roofing/chat", { message: "Do you help with insurance claims?" });
assert.match(res.body.reply, /adjuster/);
res = await post("/api/business/kai-demo-plumbing/chat", { message: "How much is a water heater?" });
assert.match(res.body.reply, /Water heater replacement/);
assert.doesNotMatch(res.body.reply, /Drain cleaning/, "only the item asked about");
assert.equal(res.body.action, "quote");
res = await post("/api/business/kai-demo-plumbing/chat", { message: "Can someone come out Tuesday?" });
assert.equal(res.body.action, "appointment");
assert.doesNotMatch(res.body.reply, /\b(booked|confirmed)\b/i);
res = await post("/api/business/demo-plumber-001/chat", { message: "hi" });
assert.equal(res.status, 404, "non-members have no KAI");
console.log("✓ Business KAI answers from the profile");

const lead = { type: "quote", name: "Sam Tester", phone: "(317) 555-0100", details: "Leaking water heater", consent: true };
res = await post("/api/business/kai-demo-plumbing/request", lead);
assert.equal(res.status, 200);
assert.match(res.body.reference, /^KP-[A-Z2-9]{6}$/);
assert.equal(res.body.dry_run, true);
res = await post("/api/business/kai-demo-plumbing/request", { ...lead, consent: false });
assert.equal(res.status, 400);
res = await post("/api/business/kai-demo-plumbing/request", { ...lead, phone: "" });
assert.equal(res.status, 400);
res = await post("/api/business/kai-demo-plumbing/request", { ...lead, type: "appointment" });
assert.equal(res.status, 400, "appointment needs a preferred time");
res = await post("/api/business/kai-demo-plumbing/request", { ...lead, type: "appointment", preferred_time: "Tuesday morning" });
assert.equal(res.status, 200);
assert.match(res.body.message, /isn't confirmed/);
res = await post("/api/business/demo-plumber-001/request", lead);
assert.equal(res.status, 404, "non-members can't take requests");
console.log("✓ quote and appointment requests (dry run)");

// ---------- GHL widgets per business ----------
{
  const { ghlWidgetsFor, producers } = await import("../src/config.js");
  const plumbing = producers.find((p) => p.id === "kai-demo-plumbing");
  const windows = producers.find((p) => p.id === "kai-demo-windows");
  process.env.WIDGET_ID_PLUMBER = "voice-plumber";
  process.env.CHAT_WIDGET_ID = "chat-subaccount";
  process.env.CHAT_WIDGET_ID_WINDOWS = "chat-windows";
  assert.deepEqual(ghlWidgetsFor(plumbing), { voice: "voice-plumber", chat: "chat-subaccount" });
  assert.deepEqual(ghlWidgetsFor(windows), { voice: "", chat: "chat-windows" });
  assert.equal((await getBusiness("kai-demo-plumbing")).ghl.voice, "voice-plumber");
  delete process.env.CHAT_WIDGET_ID;
  delete process.env.CHAT_WIDGET_ID_WINDOWS;
  delete process.env.WIDGET_ID_PLUMBER;
  assert.deepEqual(ghlWidgetsFor(plumbing), { voice: "", chat: "" });
  console.log("✓ GHL voice and chat widgets per business");
}

console.log("\nV1 tests passed");
process.exit(0);

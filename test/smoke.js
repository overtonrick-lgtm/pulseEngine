// End-to-end smoke test with Google Places and GHL mocked.
// Run: npm test
import assert from "node:assert/strict";

process.env.PORT = process.env.PORT || "3999";
process.env.GOOGLE_PLACES_API_KEY = "test-google-key";
process.env.GHL_PRIVATE_TOKEN = "test-ghl-token";
process.env.GHL_LOCATION_ID = "loc_test";
process.env.GHL_PIPELINE_ID = "pipe_test";
process.env.GHL_STAGE_NEW_INQUIRY_ID = "stage_new";
process.env.MCP_API_KEY = "secret";
process.env.WIDGET_ID_CONSUMER = "w_consumer";

const calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith("https://places.googleapis.com")) {
    calls.push({ kind: "places", body: JSON.parse(init.body) });
    return Response.json({
      places: [
        { id: "p1", displayName: { text: "Tiny Reviews Plumbing" }, rating: 5, userRatingCount: 3, nationalPhoneNumber: "(317) 555-0101", businessStatus: "OPERATIONAL" },
        { id: "p2", displayName: { text: "Big Name Plumbing" }, rating: 4.8, userRatingCount: 420, nationalPhoneNumber: "(317) 555-0102", websiteUri: "https://example.com", businessStatus: "OPERATIONAL", currentOpeningHours: { openNow: true } },
        { id: "p3", displayName: { text: "Closed Pipes" }, rating: 4.9, userRatingCount: 80, businessStatus: "CLOSED_PERMANENTLY" },
      ],
    });
  }
  if (u.startsWith("https://services.leadconnectorhq.com")) {
    const path = u.replace("https://services.leadconnectorhq.com", "");
    calls.push({ kind: "ghl", method: init.method, path, body: init.body ? JSON.parse(init.body) : null });
    if (path === "/contacts/upsert") return Response.json({ new: true, contact: { id: "c_1" } });
    if (path.startsWith("/opportunities/search")) return Response.json({ opportunities: [] });
    if (path === "/opportunities/") return Response.json({ opportunity: { id: "o_1" } });
    return Response.json({ ok: true });
  }
  return realFetch(url, init);
};

await import("../src/server.js");
await new Promise((r) => setTimeout(r, 300));
const base = `http://localhost:${process.env.PORT}`;

const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");

// Unauthorized without key
const unauth = await realFetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
assert.equal(unauth.status, 401, "MCP should require key");

const client = new Client({ name: "smoke", version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp?key=secret`)));

const { tools } = await client.listTools();
assert.deepEqual(tools.map((t) => t.name).sort(), ["get_business_profile", "get_handoff_context", "handoff_to_business", "request_human_followup", "search_businesses", "submit_business_request"]);
console.log("✓ tools listed:", tools.map((t) => t.name).join(", "));

// 1. Search: plumber in Carmel -> partner available, ranking by Bayesian score, closed filtered
let r = await client.callTool({ name: "search_businesses", arguments: { service: "plumbing", location: "Carmel, IN", need: "water heater leaking" } });
let data = r.structuredContent;
assert.equal(data.service, "plumber");
assert.equal(data.kai_partners_available[0].producer_id, "kai-demo-plumbing");
assert.equal(data.options[0].name, "Big Name Plumbing", "4.8/420 should outrank 5.0/3");
assert.ok(!data.options.some((o) => o.name === "Closed Pipes"), "closed businesses filtered");
const placesBody = calls.find((c) => c.kind === "places").body;
assert.equal(placesBody.regionCode, "US", "US-wide search");
assert.equal(placesBody.textQuery, "plumber in Carmel, IN");
assert.ok(!placesBody.locationRestriction, "no area restriction");
assert.ok(data.options.some((o) => o.producer_id === "kai-demo-plumbing"), "KAI member listed among the results");

// 1b. Anywhere in the US, any kind of business
r = await client.callTool({ name: "search_businesses", arguments: { service: "dentist", location: "Austin, TX" } });
assert.equal(calls.filter((c) => c.kind === "places").at(-1).body.textQuery, "dentist in Austin, TX");
assert.equal(r.structuredContent.kai_partners_available.length, 0);
assert.equal(r.structuredContent.coverage_area, "the United States");
console.log("✓ search plumber/Carmel: partner offered, ranking ok, closed filtered");

// 2. Search: roofing in Greenwood -> no roofing partner there
r = await client.callTool({ name: "search_businesses", arguments: { service: "roofer", location: "Greenwood, IN" } });
assert.equal(r.structuredContent.kai_partners_available.length, 0);
assert.match(r.structuredContent.guidance, /No KAI Pulse partner/);
console.log("✓ search roofing/Greenwood: no partner, list all options");

// 3. Handoff without consent -> refused
r = await client.callTool({ name: "handoff_to_business", arguments: { producer_id: "kai-demo-plumbing", consent: false, phone: "317-555-0199" } });
assert.equal(r.isError, true);
console.log("✓ handoff refused without consent");

// 4. Handoff OK -> GHL contact, tags, note, opportunity
r = await client.callTool({
  name: "handoff_to_business",
  arguments: { producer_id: "kai-demo-plumbing", consent: true, name: "Jane Doe", phone: "+1 (317) 555-0199", location: "Carmel, IN", need: "Water heater leaking", urgency: "today", summary: "Basement water heater leaking since morning." },
});
data = r.structuredContent;
assert.equal(data.ok, true);
assert.match(data.inquiry_id, /^KP-[A-Z0-9]{6}$/);
assert.equal(data.transfer_to, "Plumber KAI");
assert.equal(data.crm.status, "ok");
assert.equal(data.crm.opportunity_id, "o_1");
const ghlPaths = calls.filter((c) => c.kind === "ghl").map((c) => c.path);
assert.ok(ghlPaths.includes("/contacts/upsert") && ghlPaths.includes("/contacts/c_1/notes") && ghlPaths.includes("/opportunities/"));
const inquiryId = data.inquiry_id;
console.log(`✓ handoff ok: ${inquiryId}, contact + note + opportunity created`);

// 5. Duplicate handoff -> same inquiry id, no new opportunity
const oppCreates = calls.filter((c) => c.path === "/opportunities/").length;
r = await client.callTool({ name: "handoff_to_business", arguments: { producer_id: "kai-demo-plumbing", consent: true, phone: "3175550199" } });
assert.equal(r.structuredContent.duplicate, true);
assert.equal(r.structuredContent.inquiry_id, inquiryId);
assert.equal(calls.filter((c) => c.path === "/opportunities/").length, oppCreates);
console.log("✓ duplicate handoff detected");

// 6. Context by id and by phone
r = await client.callTool({ name: "get_handoff_context", arguments: { inquiry_id: inquiryId.toLowerCase() } });
assert.equal(r.structuredContent.found, true);
assert.equal(r.structuredContent.context.need, "Water heater leaking");
r = await client.callTool({ name: "get_handoff_context", arguments: { phone: "317.555.0199" } });
assert.equal(r.structuredContent.context.inquiry_id, inquiryId);
console.log("✓ context found by inquiry id and by phone");

// 6b. Partner agent asks with no reference: gets the newest handoff to it, once
r = await client.callTool({ name: "get_handoff_context", arguments: { producer_id: "kai-demo-roofing" } });
assert.equal(r.structuredContent.found, false, "no roofing handoff yet");
r = await client.callTool({ name: "get_handoff_context", arguments: { producer_id: "kai-demo-plumbing" } });
assert.equal(r.structuredContent.found, true);
assert.equal(r.structuredContent.source, "recent-handoff");
assert.equal(r.structuredContent.context.inquiry_id, inquiryId);
r = await client.callTool({ name: "get_handoff_context", arguments: { producer_id: "kai-demo-plumbing" } });
assert.equal(r.structuredContent.found, false, "each handoff is handed out once");
console.log("✓ partner gets the latest handoff without a reference");

// 7. Human follow-up
r = await client.callTool({ name: "request_human_followup", arguments: { name: "Jane", phone: "3175550199", reason: "wants a person" } });
assert.equal(r.structuredContent.ok, true);
console.log("✓ human follow-up recorded");

// 7b. Business agents (voice + chat): profile and quote/appointment requests
r = await client.callTool({ name: "get_business_profile", arguments: { producer_id: "kai-demo-roofing" } });
assert.equal(r.structuredContent.found, true);
assert.equal(r.structuredContent.agent_name, "Roofing KAI");
assert.ok(r.structuredContent.published_price_ranges.length > 0);
r = await client.callTool({ name: "get_business_profile", arguments: { business_name: "Plumber KAI" } });
assert.equal(r.structuredContent.producer_id, "kai-demo-plumbing");
r = await client.callTool({ name: "get_business_profile", arguments: { producer_id: "nope" } });
assert.equal(r.structuredContent.found, false);
assert.ok(r.structuredContent.businesses.length >= 2);
r = await client.callTool({ name: "submit_business_request", arguments: { producer_id: "kai-demo-roofing", type: "quote", consent: false, name: "Al" , phone: "3175550111" } });
assert.equal(r.isError, true, "consent required");
r = await client.callTool({
  name: "submit_business_request",
  arguments: { producer_id: "kai-demo-roofing", type: "appointment", consent: true, name: "Al Roof", phone: "3175550111", details: "Hail inspection", preferred_time: "Friday morning", channel: "voice" },
});
assert.equal(r.structuredContent.ok, true);
assert.match(r.structuredContent.reference, /^KP-/);
assert.match(r.structuredContent.say, /isn't confirmed/);
console.log("✓ business agent tools: profile and request");

// 8. Automatic website switch: page registers, handoff happens, page gets the switch
let sres = await realFetch(`${base}/api/session`, { method: "POST" });
const { session_id } = await sres.json();
await realFetch(`${base}/api/session/${session_id}`); // heartbeat
r = await client.callTool({
  name: "handoff_to_business",
  arguments: { producer_id: "kai-demo-roofing", consent: true, name: "Sam Roof", phone: "317-555-0777", location: "Fishers, IN", need: "hail damage" },
});
assert.equal(r.structuredContent.switch_mode, "website");
assert.equal(r.structuredContent.screen_switch, true);
assert.match(r.structuredContent.say, /screen will connect you to Roofing KAI/);
sres = await realFetch(`${base}/api/session/${session_id}`);
let sdata = await sres.json();
assert.equal(sdata.switch.widget, "roofing");
assert.equal(sdata.switch.inquiry_id, r.structuredContent.inquiry_id);
sres = await realFetch(`${base}/api/session/${session_id}`);
assert.equal((await sres.json()).switch, null, "switch delivered once");
console.log("✓ automatic website switch to Roofing KAI");

// 9. No active page -> no switch assigned
await new Promise((res) => setTimeout(res, 50));
r = await client.callTool({ name: "handoff_to_business", arguments: { producer_id: "kai-demo-plumbing", consent: true, phone: "317-555-0888" } });
assert.equal(r.structuredContent.screen_switch, false, "session already used its switch");
console.log("✓ no switch without a waiting page");

await client.close();

// 10. Website endpoints
let res = await realFetch(`${base}/`);
assert.equal(res.status, 200);
assert.match(await res.text(), /Ask KAI/);
res = await realFetch(`${base}/config.js`);
assert.match(await res.text(), /w_consumer/);
res = await realFetch(`${base}/api/search?service=plumber&location=46220`);
data = await res.json();
assert.equal(data.kai_partners_available.length, 1, "ZIP 46220 in plumber area");
res = await realFetch(`${base}/api/forms/request`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "A", service: "plumber", location: "Indy" }) });
assert.equal(res.status, 400, "needs phone or email");
res = await realFetch(`${base}/api/forms/business`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "claim", business_name: "Big Name Plumbing", owner_name: "Bob", category: "Plumber", city: "Carmel", email: "bob@example.com" }) });
assert.equal(res.status, 200);
console.log("✓ website, config, search API and forms ok");

console.log("\nAll smoke tests passed.");
process.exit(0);

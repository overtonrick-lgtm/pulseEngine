// Demo-mode test: no Google key, so search uses the built-in fictional listings.
// Run: npm test
import assert from "node:assert/strict";

delete process.env.GOOGLE_PLACES_API_KEY;
delete process.env.GHL_PRIVATE_TOKEN;
process.env.PORT = "3998";
process.env.MCP_API_KEY = "";

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith("https://places.googleapis.com")) throw new Error("Google must not be called in demo mode");
  return realFetch(url, init);
};

const { searchBusinesses, usingDemoData } = await import("../src/tools.js");
const { demoBusinesses, demoServices } = await import("../src/demo-places.js");

assert.equal(usingDemoData(), true);
assert.ok(demoBusinesses.length >= 150, "expected many demo businesses");
assert.ok(demoServices.length >= 15, "expected many demo services");
for (const b of demoBusinesses) assert.match(b.phone, /^\(\d{3}\) 555-01\d\d$/, `${b.name} must use a fictional 555-01xx number`);
console.log(`✓ ${demoBusinesses.length} demo businesses across ${demoServices.length} services`);

let d = await searchBusinesses({ service: "plumbing", location: "Carmel, IN", need: "water heater leaking", limit: 10 });
assert.equal(d.demo, true);
assert.equal(d.source, "Demo data");
assert.equal(d.service, "plumber");
assert.deepEqual(d.kai_partners_available.map((p) => p.producer_id), ["kai-demo-plumbing"]);
assert.ok(d.options.length >= 3);
assert.ok(d.options.some((o) => o.kai_available && o.producer_id === "kai-demo-plumbing"), "partner listed among options");
for (let i = 1; i < d.options.length; i++) assert.ok(d.options[i - 1].score >= d.options[i].score, "sorted by score");
console.log("✓ plumber / Carmel: partner offered,", d.options.length, "options");

d = await searchBusinesses({ service: "roofer", location: "Fishers", limit: 5 });
assert.deepEqual(d.kai_partners_available.map((p) => p.producer_id), ["kai-demo-roofing"]);
console.log("✓ roofer / Fishers: roofing partner offered");

d = await searchBusinesses({ service: "roofing", location: "Greenwood", limit: 5 });
assert.equal(d.kai_partners_available.length, 0);
assert.ok(d.options.length >= 3);
console.log("✓ roofing / Greenwood: no partner, options only");

d = await searchBusinesses({ service: "electrician", location: "46220", limit: 5 });
assert.equal(d.kai_partners_available.length, 0);
assert.ok(d.options.length >= 3 && d.options.every((o) => o.demo));
console.log("✓ electrician / 46220: demo options");

d = await searchBusinesses({ service: "plumber", location: "Chicago", limit: 5 });
assert.equal(d.options.length, 0);
assert.match(d.guidance, /Central Indiana/);
console.log("✓ outside area handled");

// Website endpoints in demo mode
await import("../src/server.js");
await new Promise((r) => setTimeout(r, 300));
const base = `http://localhost:${process.env.PORT}`;
const health = await (await realFetch(`${base}/health`)).json();
assert.equal(health.search_source, "demo");
const cfgJs = await (await realFetch(`${base}/config.js`)).text();
assert.match(cfgJs, /"searchSource":"demo"/);
assert.equal((await realFetch(`${base}/test`)).status, 200);
const api = await (await realFetch(`${base}/api/search?service=hvac&location=Noblesville`)).json();
assert.ok(api.options.length >= 3 && api.demo);
console.log("✓ /health, /config.js, /test and /api/search work in demo mode");

console.log("\nDemo-mode tests passed.");
process.exit(0);

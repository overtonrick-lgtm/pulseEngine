// Small key-value store shared by every server instance.
// On Vercel each request can land on a different instance, so handoffs,
// voice-switch sessions and the Google usage counter live in Redis
// (Upstash, added from the Vercel Marketplace). Locally, or when no Redis
// is configured, an in-memory map is used instead.
//
// Env (either pair works; the Vercel Upstash integration sets the KV_* pair):
//   UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
//   KV_REST_API_URL        + KV_REST_API_TOKEN
const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
const PREFIX = "kaipulse:";

export const kvBackend = URL_ && TOKEN ? "redis" : "memory";

async function redis(...cmd) {
  const res = await fetch(URL_, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
    signal: AbortSignal.timeout(5000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(`Redis ${cmd[0]} failed: ${data.error || res.status}`);
  return data.result;
}

// ---------- memory fallback ----------
const mem = new Map(); // key -> { value, exp }
function memGet(key) {
  const hit = mem.get(key);
  if (!hit) return null;
  if (hit.exp && hit.exp < Date.now()) {
    mem.delete(key);
    return null;
  }
  return hit.value;
}
function memSet(key, value, ttlSec) {
  mem.set(key, { value, exp: ttlSec ? Date.now() + ttlSec * 1000 : 0 });
  if (mem.size > 20000) mem.delete(mem.keys().next().value);
}

/** Read a JSON value (null if missing). */
export async function get(key) {
  key = PREFIX + key;
  if (kvBackend === "memory") {
    const v = memGet(key);
    return v == null ? null : JSON.parse(v);
  }
  const v = await redis("GET", key);
  return v == null ? null : JSON.parse(v);
}

/** Write a JSON value with an optional time to live in seconds. */
export async function set(key, value, ttlSec = 0) {
  key = PREFIX + key;
  const v = JSON.stringify(value);
  if (kvBackend === "memory") return memSet(key, v, ttlSec);
  if (ttlSec) await redis("SET", key, v, "EX", String(Math.ceil(ttlSec)));
  else await redis("SET", key, v);
}

/** Set only if the key does not exist yet. Returns true if it was set. */
export async function setOnce(key, value, ttlSec) {
  key = PREFIX + key;
  const v = JSON.stringify(value);
  if (kvBackend === "memory") {
    if (memGet(key) != null) return false;
    memSet(key, v, ttlSec);
    return true;
  }
  return (await redis("SET", key, v, "NX", "EX", String(Math.ceil(ttlSec)))) === "OK";
}

/** Add 1 and return the new count; the key expires ttlSec after it is created. */
export async function incr(key, ttlSec) {
  key = PREFIX + key;
  if (kvBackend === "memory") {
    const n = Number(memGet(key) || 0) + 1;
    const hit = mem.get(key);
    mem.set(key, { value: String(n), exp: hit?.exp || Date.now() + ttlSec * 1000 });
    return n;
  }
  const n = await redis("INCR", key);
  if (n === 1) await redis("EXPIRE", key, String(Math.ceil(ttlSec)));
  return n;
}

/** Current count (0 if missing). */
export async function count(key) {
  key = PREFIX + key;
  if (kvBackend === "memory") return Number(memGet(key) || 0);
  return Number((await redis("GET", key)) || 0);
}

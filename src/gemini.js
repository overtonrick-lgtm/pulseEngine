// Minimal Google Gemini API client (generateContent over REST).
// Docs: https://ai.google.dev/api/generate-content
// Function calling: model parts are sent back exactly as received, so Gemini's
// thought signatures stay attached to their function calls.
import { config } from "./config.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";
let workingModel = null; // set after the first model that answers

// Chat needs fast answers, so thinking is kept to the minimum each model allows.
function thinkingFor(model) {
  if (/gemini-2\.5-flash/.test(model)) return { thinkingBudget: 0 };
  if (/gemini-2\.5-pro/.test(model)) return { thinkingBudget: 128 };
  if (/gemini-3|-latest$/.test(model)) return { thinkingLevel: "low" };
  return null;
}

async function call(model, body) {
  const thinking = thinkingFor(model);
  if (thinking) body = { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: thinking } };
  const started = Date.now();
  const res = await fetch(`${BASE}/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": config.gemini.apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  console.log(`[gemini] ${model} ${res.status} in ${Date.now() - started} ms`);
  if (!res.ok) {
    const err = new Error(`Gemini ${res.status}: ${data?.error?.message || res.statusText}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/**
 * One generateContent call. Tries GEMINI_MODEL, then GEMINI_FALLBACK_MODEL if
 * the first is unknown or unavailable.
 * @returns {{ parts: object[], text: string, calls: {name, args, id}[], finish: string }}
 */
export async function generate({ system, contents, tools, temperature = 0.4, maxTokens = 2048 }) {
  const body = {
    contents,
    generationConfig: { temperature, maxOutputTokens: maxTokens },
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    ...(tools?.length ? { tools: [{ functionDeclarations: tools }] } : {}),
  };
  const models = [workingModel || config.gemini.model, config.gemini.fallbackModel].filter((m, i, a) => m && a.indexOf(m) === i);
  let lastErr;
  for (const model of models) {
    try {
      const data = await call(model, body);
      workingModel = model;
      const cand = data.candidates?.[0];
      if (!cand) throw new Error(`Gemini returned no answer (${data.promptFeedback?.blockReason || "no candidates"})`);
      const parts = cand.content?.parts || [];
      return {
        parts,
        text: parts.filter((p) => typeof p.text === "string" && !p.thought).map((p) => p.text).join("").trim(),
        calls: parts.filter((p) => p.functionCall).map((p) => ({ name: p.functionCall.name, args: p.functionCall.args || {}, id: p.functionCall.id })),
        finish: cand.finishReason || "",
        model,
      };
    } catch (err) {
      lastErr = err;
      // Unknown model or capacity problem: try the fallback. Anything else: stop.
      if (![404, 400, 429, 500, 503].includes(err.status) && err.name !== "TimeoutError") throw err;
    }
  }
  throw lastErr;
}

/** Text history ([{role:"user"|"assistant", text}]) to Gemini contents. */
export function toContents(history) {
  return history.map((h) => ({ role: h.role === "assistant" ? "model" : "user", parts: [{ text: h.text }] }));
}

/** One tiny request to a model: { model, ok, status, ms, text|error }. */
export async function probe(model) {
  const started = Date.now();
  try {
    const data = await call(model, { contents: [{ role: "user", parts: [{ text: "Reply with the word OK." }] }], generationConfig: { maxOutputTokens: 20 } });
    const text = (data.candidates?.[0]?.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join("");
    return { model, ok: true, ms: Date.now() - started, text };
  } catch (err) {
    return { model, ok: false, status: err.status || null, ms: Date.now() - started, error: String(err.message).slice(0, 300) };
  }
}

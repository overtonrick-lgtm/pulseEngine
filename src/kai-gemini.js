// Gemini-powered turn for Consumer KAI (Ask KAI). Loaded when GEMINI_API_KEY
// is set. Gemini decides when to search; the search is our own code.
import { generate, toContents } from "./gemini.js";
import { systemPrompt, searchToolSchema, SEARCH_TOOL_DESCRIPTION, runSearchTool, cleanHistory } from "./kai-ai-tools.js";
import { summarize, suggestionsFor } from "./kai-engine.js";

export async function geminiTurn(message, state, history) {
  const contents = [...toContents(cleanHistory(history)), { role: "user", parts: [{ text: String(message).slice(0, 1000) }] }];
  const tools = [{ name: "search_businesses", description: SEARCH_TOOL_DESCRIPTION, parameters: searchToolSchema({ strict: false }) }];
  let search = null;
  let current = state;
  let needLocation = false;

  for (let i = 0; i < 4; i++) {
    const out = await generate({ system: systemPrompt(current), contents, tools });
    if (!out.calls.length) {
      if (!out.text && out.finish && out.finish !== "STOP") throw new Error(`Gemini stopped: ${out.finish}`);
      return {
        reply: out.text || (search ? summarize(search, current) : "What do you need help with, and where?"),
        state: current,
        search,
        need_location: needLocation && !search,
        suggestions: search ? suggestionsFor(search, current) : [],
      };
    }

    contents.push({ role: "model", parts: out.parts });
    const responses = [];
    for (const c of out.calls) {
      let result;
      if (c.name !== "search_businesses") {
        result = { error: `Unknown tool ${c.name}` };
      } else {
        const r = await runSearchTool(c.args, current);
        if (r.search) {
          search = r.search;
          current = r.next;
        }
        if (r.need_location) needLocation = true;
        result = r.brief ?? { error: r.error };
      }
      responses.push({ functionResponse: { name: c.name, response: result, ...(c.id ? { id: c.id } : {}) } });
    }
    contents.push({ role: "user", parts: responses });
  }

  return {
    reply: search ? summarize(search, current) : "Sorry, I didn't catch that. What do you need, and where?",
    state: current,
    search,
    need_location: needLocation && !search,
    suggestions: search ? suggestionsFor(search, current) : [],
  };
}

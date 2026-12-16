// Claude-powered turn for Consumer KAI. Loaded only when ANTHROPIC_API_KEY is
// set. Claude decides when to search; the search itself is our own code, so
// every business shown comes from the listings, never from the model.
import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";
import { systemPrompt, searchToolSchema, SEARCH_TOOL_DESCRIPTION, runSearchTool, cleanHistory as baseHistory } from "./kai-ai-tools.js";
import { summarize, suggestionsFor } from "./kai-engine.js";

const client = new Anthropic({ apiKey: config.anthropic.apiKey, timeout: 30_000, maxRetries: 1 });

const tools = () => [{ name: "search_businesses", description: SEARCH_TOOL_DESCRIPTION, input_schema: searchToolSchema() }];

const cleanHistory = (history) => baseHistory(history).map((m) => ({ role: m.role, content: m.text }));

async function runTool(input, state) {
  return runSearchTool(input, state);
}

export async function claudeTurn(message, state, history) {
  const messages = [...cleanHistory(history), { role: "user", content: String(message).slice(0, 1000) }];
  let search = null;
  let current = state;

  for (let i = 0; i < 4; i++) {
    const response = await client.beta.messages.create({
      model: config.anthropic.model,
      max_tokens: 16000,
      output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: systemPrompt(current),
      tools: tools(),
      messages,
    });
    if (response.stop_reason === "refusal") throw new Error("Claude declined this request");

    const toolUses = response.content.filter((b) => b.type === "tool_use");
    if (response.stop_reason !== "tool_use" || !toolUses.length) {
      const reply = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      return {
        reply: reply || (search ? summarize(search, current) : "What do you need help with, and in which city or ZIP?"),
        state: current,
        search,
        suggestions: search ? suggestionsFor(search, current) : [],
      };
    }

    messages.push({ role: "assistant", content: response.content });
    const results = [];
    for (const t of toolUses) {
      const out = await runTool(t.input, current);
      if (out.search) {
        search = out.search;
        current = out.next;
      }
      results.push({
        type: "tool_result",
        tool_use_id: t.id,
        content: JSON.stringify(out.brief ?? { error: out.error }),
        ...(out.error ? { is_error: true } : {}),
      });
    }
    messages.push({ role: "user", content: results });
  }

  // Ran out of rounds: answer from what we have.
  return {
    reply: search ? summarize(search, current) : "Sorry, I didn't catch that. What do you need, and where?",
    state: current,
    search,
    suggestions: search ? suggestionsFor(search, current) : [],
  };
}

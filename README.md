# KAI Pulse test build

One small Node service, deployed on Render, that does two jobs:

1. **Website** (`/`): the Ask KAI voice agent in the centre of the page, a "Find a pro" search with live Google results, Business KAI Available / Claim This Business cards, and two forms (request a service; list or claim a business).
2. **MCP server** (`POST /mcp`): tools that GHL Voice AI agents call during a conversation.

| MCP tool | Used by | What it does |
| --- | --- | --- |
| `search_businesses` | Consumer KAI | Google Places search inside Central Indiana, ranked by rating and review count, plus which KAI partners cover the request |
| `handoff_to_business` | Consumer KAI | After consent: creates the inquiry ID, prevents duplicates, upserts the GHL contact, adds a handoff note and opens the opportunity at New Inquiry |
| `get_handoff_context` | Plumber KAI, Roofing KAI | Loads what the caller already told KAI Pulse (by reference or phone) |
| `request_human_followup` | All agents | Tags the contact `human-handoff` so a workflow alerts staff (web voice can't be transferred to a phone) |

**Automatic switch.** For plumbing and roofing requests, once the consumer agrees to share their details, they move to Plumber KAI or Roofing KAI without picking anything. `SWITCH_MODE=website` (default): the page swaps to the partner's voice widget with a short countdown and shows the reference. `SWITCH_MODE=transfer`: GHL Agent Transfer moves the live call. Other services get options only.

The two test partners (KAI Demo Plumbing, KAI Demo Roofing) live in `data/producers.json`. Adding a partner, or a new service, is an edit to that file.

## Run locally

```bash
npm install
cp .env.example .env    # fill in what you have; GHL can stay empty (dry run)
node --env-file=.env src/server.js
npm test                # smoke test (Google and GHL mocked) + demo-mode test
```

Open http://localhost:3000. Test lab: http://localhost:3000/test. Health check: http://localhost:3000/health

## Test lab

`/test` shows the setup status (widgets, search source, CRM, switch mode), links to each voice agent, the test scenarios with the phrases to say, and a search inspector that shows the exact result and guidance the MCP tool returns to KAI.

## Deploy to Render

1. Push this folder to a GitHub repo.
2. Render → New → Blueprint → pick the repo (it reads `render.yaml`). Or New → Web Service: build `npm ci`, start `npm start`, Node 22.
3. Set the environment variables from `.env.example` in Render → Environment.
4. Use the **Starter** plan for demos. On the free plan the service sleeps after 15 minutes idle, and the first voice tool call then takes 30–60 seconds, which breaks the conversation.
5. Your MCP URL for GHL: `https://<app>.onrender.com/mcp?key=<MCP_API_KEY>`

## Demo listings (no Google key)

While `GOOGLE_PLACES_API_KEY` is empty, search uses `data/demo-businesses.json`: about 180 fictional businesses across 17 services in Central Indiana, with 555-01xx phone numbers. The site shows a "Test version" strip and "Demo listing" tags, and KAI's guidance says the listings are fictional. As soon as the key is set (and the service restarts), only Google Places is used and the demo file is ignored. The KAI partners (KAI Demo Plumbing, KAI Demo Roofing) appear among the options in both modes.

## Google Places key

1. Google Cloud console → new project (later: a project owned by Kennect.AI) → enable **Places API (New)**.
2. Billing must be enabled, even though demo volume stays inside the free monthly usage.
3. Create an API key, restrict it to Places API (New).
4. Set a quota cap: APIs & Services → Places API (New) → Quotas → limit Text Search requests per day (e.g. 300). The service also stops itself at `PLACES_DAILY_LIMIT`.

Search requests phone, website, rating and hours, which are billed as Text Search Enterprise (1,000 free requests per month). Results are cached for 30 minutes per query.

## GHL agent setup

See [AGENTS.md](AGENTS.md).

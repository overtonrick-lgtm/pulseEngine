# KAI Pulse test build

One small Node service, deployed on Render, with three parts:

1. **V1 website** (the client's Phase 01 flow, built around a conversation):
   - `/` Home (01B): one **Ask KAI Anything** bar, typed or spoken (browser speech recognition), and four recent-search shortcuts for this browser session. The defaults are Find a plumber near me, Find a roofer near me, Get a quote for new windows and Book a dog groomer.
   - `/search` The conversation: KAI's answer, visual result cards, and follow-ups such as "highest rated", "open now", "only KAI Pulse businesses", "what about Fishers?", See More, or another service. Cards for **KAI Pulse businesses** have Talk to KAI and Request a Quote. Other businesses have Call, Get Directions and Claim This Business.
   - `/business/:id` The business profile. Members get a **Business KAI** chat that answers from their own services, hours, area, published price ranges and FAQs, with **Request a Quote**, **Schedule an Appointment** and **Call Business**. Requests go to GHL as a contact with tags, a note (request + chat transcript) and an opportunity at Quote Requested or Appointment Requested.
   - The consumer always chooses the business. Nothing switches automatically.
2. **MCP server** (`POST /mcp`): tools for the GHL Voice AI agents (the earlier voice test, still at `/voice`).
3. **Test lab** (`/test`).

**Who answers in the chat.** Without `ANTHROPIC_API_KEY`, both KAIs use a built-in rule-based engine (works offline, deterministic). With the key, Claude (`claude-opus-5-5`, low effort, server-side refusal fallback on) writes the replies. The business list always comes from our own search, never from the model. If Claude fails, the chat falls back to the rules. `/health` shows `kai_engine`.

**Members.** KAI Pulse businesses live in `data/producers.json`: KAI Demo Plumbing, KAI Demo Roofing, KAI Demo Windows and KAI Demo Pet Grooming. Each has its profile content (services, prices, FAQs). Adding a member is an edit to that file.

### Voice agents (GHL, `/voice`)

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
npm test                # smoke test (Google and GHL mocked) + demo-mode test + V1 test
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

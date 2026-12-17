# KAI Pulse

KAI Pulse by Kennect.AI helps people anywhere in the US find a local business and get things done, and gives businesses an AI (chat and voice) that turns those conversations into leads in their CRM.

One Node service (the **engine**), deployed on Vercel, with three parts:

1. **V1 website** (the client's Phase 01 flow, built around a conversation):
   - `/` Home (01B): one **Ask KAI Anything** bar, typed or spoken (browser speech recognition), and four recent-search shortcuts for this browser session. The defaults are Find a plumber near me, Find a roofer near me, Get a quote for new windows and Book a dog groomer.
   - `/search` The conversation: KAI's answer, visual result cards, and follow-ups such as "highest rated", "open now", "only KAI Pulse businesses", "what about Denver?", "near me" (with **Use my location**), See More, or another service. Cards show the business photo, rating, reviews, hours and price level from Google. Cards for **KAI Pulse businesses** have Talk to KAI and Request a Quote. Other businesses have Call, Get Directions and Claim This Business.
   - `/business/:id` The business profile. Every business gets photos, weekly hours, recent Google reviews, payments, accessibility and parking from Google Place Details. Members get a **Business KAI** chat that answers from their own services, hours, area, published price ranges and FAQs, with **Request a Quote**, **Schedule an Appointment** and **Call Business**. Requests go to GHL as a contact with tags, a note (request + chat transcript) and an opportunity at Quote Requested or Appointment Requested.
   - The consumer always chooses the business. Nothing switches automatically.
2. **MCP server** (`POST /mcp`): the engine's tools for every GHL agent: the Consumer KAI voice agent and each business's Voice AI and Conversation AI agents.
3. **Test lab** (`/test`).

**Search.** With `GOOGLE_PLACES_API_KEY`, search covers the whole US and any kind of business (Google Places API (New): Text Search, Place Details, Place Photos). Photos go through `/api/photo`, so the key never reaches the browser. Results are ranked by a review-weighted rating (a 4.8 with 400 reviews beats a 5.0 with 3). Without the key, fictional demo listings for Central Indiana are used.

**Who answers in the chat.** In order: **Gemini** (`GEMINI_API_KEY`, model `GEMINI_MODEL`), then **Claude** (`ANTHROPIC_API_KEY`), then a built-in rule-based engine. The AI decides when to search and how to explain the results; the businesses always come from our own search, never from the model. If an engine fails, the next one answers. `/health` shows `kai_engine`.

**Members.** KAI Pulse businesses live in `data/producers.json`: KAI Demo Plumbing, KAI Demo Roofing, KAI Demo Windows and KAI Demo Pet Grooming. Each has its profile content (services, prices, FAQs). Adding a member is an edit to that file.

### Voice agents (GHL, `/voice`)

| MCP tool | Used by | What it does |
| --- | --- | --- |
| `search_businesses` | Consumer KAI | Google Places search anywhere in the US, ranked by rating and review count, plus which KAI partners cover the request |
| `handoff_to_business` | Consumer KAI | After consent: creates the inquiry ID, prevents duplicates, upserts the GHL contact, adds a handoff note and opens the opportunity at New Inquiry |
| `get_handoff_context` | Business voice agents | Loads what the caller already told KAI Pulse (by reference or phone) |
| `get_business_profile` | Business voice and chat agents | The business's services, published prices, hours, area, FAQs and rules, so every agent answers from the same data |
| `submit_business_request` | Business voice and chat agents | After consent: sends a quote or appointment request to the CRM (contact, note, opportunity at Quote/Appointment Requested) and returns the reference to read out |
| `request_human_followup` | All agents | Tags the contact `human-handoff` so a workflow alerts staff (web voice can't be transferred to a phone) |

**Automatic switch.** For plumbing and roofing requests, once the consumer agrees to share their details, they move to Plumber KAI or Roofing KAI without picking anything. `SWITCH_MODE=website` (default): the page swaps to the partner's voice widget with a short countdown and shows the reference. `SWITCH_MODE=transfer`: GHL Agent Transfer moves the live call. Other services get options only.

The two test partners (KAI Demo Plumbing, KAI Demo Roofing) live in `data/producers.json`. Adding a partner, or a new service, is an edit to that file.

## Run locally

```bash
npm install
cp .env.example .env    # fill in what you have; GHL can stay empty (dry run)
npm start               # reads .env if it exists
npm test                # smoke (Google and GHL mocked), demo mode, V1 site, live mode (Places + Gemini mocked)
```

Open http://localhost:3000. Test lab: http://localhost:3000/test. Health check: http://localhost:3000/health

## Test lab

`/test` shows the setup status (widgets, search source, CRM, switch mode), links to each voice agent, the test scenarios with the phrases to say, and a search inspector that shows the exact result and guidance the MCP tool returns to KAI.

## Deploy to Vercel

1. Vercel → Add New → Project → import the GitHub repo `overtonrick-lgtm/pulseEngine`. Framework preset: Express (detected). No build or output settings.
2. Project → Storage → Marketplace → **Upstash for Redis** → create (free plan) and connect it to the project. This adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`, which hold handoffs, voice-switch sessions and the Google usage caps across function instances.
3. Project → Settings → Environment Variables: add the variables from `.env.example` (Production and Preview), then redeploy.
4. Check `https://<app>.vercel.app/health`: `search_source: google`, `kai_engine: gemini`, `shared_store: redis`, and both GHL accounts.
5. MCP URL for every GHL agent: `https://<app>.vercel.app/mcp?key=<MCP_API_KEY>`.

`src/server.js` exports the Express app (Vercel runs it as one function, no cold-start sleep like Render's free plan); `public/` is served by Vercel's CDN; `vercel.json` maps `/business/<id>` to the profile page. Locally `npm start` still runs a normal server. `render.yaml` is kept for Render, but Vercel is the main host now.

## Where records go in GHL

| What happens | KAI Pulse main CRM (`GHL_*`, Business B) | Business sub-account (`BUSINESS_GHL_*`, Business A) |
| --- | --- | --- |
| Website forms, Get Started, Claim This Business | contact + tags + note | none |
| Quote or appointment request (website, voice agent, chat agent) | contact tagged `routed:<business>`, note, opportunity in "KAI Pulse Leads" | contact, note (with transcript), opportunity at Quote / Appointment Requested |
| Consumer KAI voice handoff | contact tagged `routed:<business>` | contact, handoff note, opportunity at New Inquiry |
| "Talk to a person" for a business | contact tagged `human-handoff` | contact tagged `human-handoff` |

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

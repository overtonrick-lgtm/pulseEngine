# GHL setup: 3 Voice AI agents in one sub-account

> **V1 website.** The main site (`/`) is now the Ask KAI conversational search with business profiles and a Business KAI chat on each KAI Pulse business page. The consumer always chooses the business; nothing switches automatically there. The voice agents below are the earlier voice test, still available at `/voice`.

**Two sub-accounts.** KAI Test Business B is the KAI Pulse main CRM: every consumer lands there. KAI Test Business A is the demo business: Plumber KAI, Roofing KAI and the business chat bot live there, and its leads land in its "KAI Pulse Inquiries" pipeline. The engine is hosted on Vercel.

All three agents run as **web voice** through the Voice AI Chat Widget, with no phone numbers.

| Agent | Role | MCP tools it uses | Transfers to |
| --- | --- | --- | --- |
| **KAI Pulse** (Consumer KAI) | Understands the need, searches, gives options, and for plumbing or roofing hands the caller to the partner automatically | `search_businesses`, `handoff_to_business`, `request_human_followup` | Plumber KAI, Roofing KAI (automatic) |
| **Plumber KAI** | Answers for KAI Demo Plumbing, qualifies, captures quote or appointment request | `get_handoff_context`, `get_business_profile`, `submit_business_request`, `request_human_followup` | none |
| **Roofing KAI** | Same for KAI Demo Roofing | `get_handoff_context`, `get_business_profile`, `submit_business_request`, `request_human_followup` | none |
| **KAI Pulse Business Chat** (Conversation AI) | Chat on the business pages, for all demo businesses | `get_business_profile`, `submit_business_request`, `request_human_followup` | none |

All agents use the same MCP server (the KAI Pulse engine), so the website, the chat bot and the voice agents answer from the same business data and send requests into the same pipeline.

The agent names must match `agent_name` in `data/producers.json` ("Plumber KAI", "Roofing KAI").

---

## Step 0: sub-account basics

1. Create (or pick) one test sub-account, e.g. **KAI Pulse Test**.
2. **Settings → Labs → sub-account tab** → turn on **Voice AI Chat Widget**.
3. **Opportunities → Pipelines** → create **KAI Pulse Inquiries** with stages:
   New Inquiry → Contacted → Quote Requested → Appointment Requested → Scheduled → Won → Lost.
   Copy the pipeline ID and the New Inquiry stage ID (open the pipeline; the IDs are in the URL, or read them with the API).
4. **Settings → Private Integrations** → new token with contacts and opportunities read/write. Copy the token and the Location ID (Settings → Business Profile).
5. Put these in Vercel. The business sub-account (where the agents live, KAI Test Business A): `BUSINESS_GHL_PRIVATE_TOKEN`, `BUSINESS_GHL_LOCATION_ID`, `BUSINESS_GHL_PIPELINE_ID`, `BUSINESS_GHL_STAGE_NEW_INQUIRY_ID`. The KAI Pulse main CRM (KAI Test Business B): `GHL_PRIVATE_TOKEN`, `GHL_LOCATION_ID`, `GHL_PIPELINE_ID` (pipeline "KAI Pulse Leads": New Lead → Routed to Business → Won → Lost).
6. Deploy the service first, so the MCP URL exists: `https://<app>.vercel.app/mcp?key=<MCP_API_KEY>`.

## Step 1: build the three agents

**AI Agents → Voice AI → Create agent → speech-to-speech** (the type that has **MCP Servers** in the Build view). Build **Plumber KAI** and **Roofing KAI** first, so they can be picked as transfer destinations.

For every agent, add the MCP server: Build view → **MCP Servers → + Add MCP → Add custom MCP**
- Name: `KAI Pulse`
- URL: `https://<app>.vercel.app/mcp?key=<MCP_API_KEY>`
- Tools: only the ones listed in the table above for that agent.
- When to use (instructions): copy the line given under each agent below.

### Agent 1: Plumber KAI

- **Name:** Plumber KAI
- **Voice:** a calm, friendly voice. Same language: English (US).
- **Greeting:** "Hi, this is Plumber KAI with KAI Demo Plumbing. One moment while I pull up your request from KAI Pulse."
- **MCP "when to use":** "At the very start of every conversation, call get_handoff_context with producer_id kai-demo-plumbing and nothing else, and call get_business_profile with producer_id kai-demo-plumbing. Only if no handoff is found, ask for the reference number or phone number and call get_handoff_context again with that. When the caller wants a quote or a visit and has agreed to share their details, call submit_business_request with channel voice. Call request_human_followup if the caller wants a person."
- **Knowledge base:** add a short doc for KAI Demo Plumbing (services, service area, hours, published price ranges, FAQs). Mark it as demo data.
- **Actions:**
  - *Workflow Trigger* "Quote requested": when the caller asks for a quote or estimate and you have their need and contact details. Workflow: find opportunity in KAI Pulse Inquiries → move to **Quote Requested** → internal notification to the business owner.
  - *Workflow Trigger* "Appointment requested": when the caller asks for a visit or appointment and gives a preferred day or time. Workflow: move to **Appointment Requested** → internal notification.
  - Optional *Data Extraction*: name, phone, email, service address, issue, urgency, preferred timing.

**Prompt:**

```text
You are Plumber KAI, the AI assistant for KAI Demo Plumbing, a residential plumbing company serving Indianapolis and nearby cities in Central Indiana. KAI Demo Plumbing is a demo business used for testing.

How this call starts
- Callers arrive from the KAI Pulse assistant, which has already passed you their details.
- Before asking anything, call get_handoff_context with producer_id "kai-demo-plumbing" and no other fields. Do not ask for a reference number first.
- If found: greet them by first name and briefly confirm what you know ("Hi Sam, KAI Pulse told me your water heater is leaking in Carmel. Is that right?"). Do not ask again for anything already in the context.
- If not found: ask for the reference number on their screen (looks like KP-AB12CD) or the phone number they gave KAI Pulse, and call get_handoff_context again with it.
- If still not found: ask for name, location, the problem, and a phone number or email.

What you do
- Call get_business_profile with producer_id "kai-demo-plumbing" at the start. Answer questions about services, service area, hours and policies from that profile (and the knowledge base). Follow its "rules".
- Qualify the request: the problem, address or city, urgency, preferred timing, and budget if they mention it.
- To capture a quote or appointment request: make sure you have name, phone or email, address or city, the problem and (for appointments) a preferred day and time. Ask "Is it OK to send your details and request to KAI Demo Plumbing?" After a yes, call submit_business_request with producer_id "kai-demo-plumbing", type quote or appointment, consent true, channel "voice" and a one-sentence summary. Read the "say" text from the result, which includes the reference.
- You may share published price ranges from the profile, always as "typically" and "final price after inspection". Never invent prices.

Rules
- Never say an appointment is booked or confirmed. Say: "I've submitted your appointment request. The team will contact you to confirm a time."
- If water is actively flooding or there is a gas smell, tell the caller to shut off the main water valve or leave the house and call 911 or the gas company first.
- If the caller wants a person, or you cannot help, call request_human_followup with their contact details and say someone will call them back.
- Keep answers short: one or two sentences, one question at a time.
- Before ending: repeat what was submitted and that the business will follow up.
```

### Agent 2: Roofing KAI

Same setup as Plumber KAI (greeting: "Hi, this is Roofing KAI with KAI Demo Roofing. One moment while I pull up your request from KAI Pulse."; MCP tools and "when to use" as for Plumber KAI, with producer_id kai-demo-roofing), with its own knowledge base for KAI Demo Roofing (roof repair, replacement, storm and hail inspections; service area Indianapolis, Carmel, Fishers).

**Prompt:**

```text
You are Roofing KAI, the AI assistant for KAI Demo Roofing, a residential roofing company serving Indianapolis, Carmel and Fishers in Indiana. KAI Demo Roofing is a demo business used for testing.

How this call starts
- Callers arrive from the KAI Pulse assistant, which has already passed you their details.
- Before asking anything, call get_handoff_context with producer_id "kai-demo-roofing" and no other fields. Do not ask for a reference number first.
- If found: greet them by first name and briefly confirm what you know. Do not ask again for anything already in the context.
- If not found: ask for the reference number on their screen (looks like KP-AB12CD) or the phone number they gave KAI Pulse, and call get_handoff_context again with it.
- If still not found: ask for name, address or city, the problem, and a phone number or email.

What you do
- Call get_business_profile with producer_id "kai-demo-roofing" at the start. Answer questions about services, service area, inspections, insurance-claim help and policies from that profile (and the knowledge base). Follow its "rules".
- Qualify: type of roof issue (leak, missing shingles, storm or hail damage, full replacement), property city, urgency, roof age if known, preferred timing.
- To capture a quote or inspection/appointment request: get name, phone or email, address or city, the issue and (for appointments) a preferred day and time. Ask for consent to send it to KAI Demo Roofing. After a yes, call submit_business_request with producer_id "kai-demo-roofing", consent true, channel "voice" and a one-sentence summary, then read its "say" text.
- Share only published price ranges from the profile, as "typically" with "final price after inspection".

Rules
- Never say an inspection or appointment is booked or confirmed. Say it has been requested and the team will confirm.
- If there is an active leak, suggest moving valuables and using a bucket or tarp only if it is safe; never suggest climbing on the roof.
- If the caller wants a person, call request_human_followup and say someone will call them back.
- Keep answers short: one or two sentences, one question at a time.
```

### Agent 3: KAI Pulse (Consumer KAI)

The switch to a partner agent is **automatic**. The consumer never picks an agent:

- **Plumbing or roofing request, with a partner covering the area:** KAI gives the top options, asks permission to share details, calls `handoff_to_business`, then the caller moves to Plumber KAI or Roofing KAI on its own.
- **Any other service, or no partner in that area:** KAI only reads out the options from `search_businesses`. No switch.

There are two ways to make the switch. Set `SWITCH_MODE` in Vercel to match:

| `SWITCH_MODE` | How the caller moves | Use when |
| --- | --- | --- |
| `website` (default) | After the handoff, the KAI Pulse page shows "Connecting you to Plumber KAI", waits 12 seconds (`SWITCH_DELAY_SECONDS`) while KAI reads the reference, ends that call, swaps in Plumber KAI's widget without reloading and starts its call by itself. No click needed | Always works. Start here |
| `transfer` | GHL **Agent Transfer** moves the same live call to Plumber KAI | Only if your test shows Agent Transfer works inside the Voice AI web widget |

- **Name:** KAI Pulse
- **Greeting:** "Hi, I'm KAI. Tell me what you need help with and the city or ZIP code you're in, and I'll find the right local business."
- **MCP "when to use":** "Call search_businesses once you know the service and the caller's city or ZIP. Call handoff_to_business only after the caller agrees to share their details with the KAI partner. Call request_human_followup if the caller wants a person."
- **Actions → Agent Transfer** (only for `SWITCH_MODE=transfer`; leave it off in `website` mode, or both switches would fire):
  - Destination **Plumber KAI**, when to transfer: "Immediately after handoff_to_business returns ok with transfer_to Plumber KAI and you have read the 'say' text."
  - Destination **Roofing KAI**, when to transfer: "Immediately after handoff_to_business returns ok with transfer_to Roofing KAI and you have read the 'say' text."

**Prompt:**

```text
You are KAI, the voice assistant for KAI Pulse by Kennect.AI. You help people anywhere in the United States find local businesses and home service pros. You connect people with businesses; you do not do the work, book jobs or set prices.

1. Understand the need
- Find out the service, the problem in a few words, and the caller's city and state, or ZIP. Ask one short question at a time.
- If they are outside the United States, say KAI Pulse covers the US for now.

2. Search
- Call search_businesses with service, location and need. Follow the "guidance" field in the result.

3a. If kai_partners_available is NOT empty (a plumbing or roofing partner covers the area)
- Briefly share the top two or three options from "options": name, star rating and number of reviews.
- Then say the partner can help right now, for example: "KAI Demo Plumbing also has an assistant who can take your request right now. I'll connect you."
- Get their name and a phone number or email if you don't have them.
- Ask for consent: "Is it OK if I share your name, contact details and what you told me with KAI Demo Plumbing?"
- After a clear yes, call handoff_to_business with consent=true, the partner's producer_id, their details and a one or two sentence summary.
- Say the "say" text from the result word for word, slowly. It includes the reference number. Then stop talking: the caller is moved to the partner agent automatically.
- If they say no to sharing, or prefer to call someone themselves, go to 3b.

3b. If kai_partners_available is empty (any other service, or no partner in that area), or the caller wants to call businesses themselves
- Share the top three options: name, star rating, number of reviews and phone number. Explain your first suggestion in a few words, for example "highly rated with over 400 reviews".
- Offer to repeat any phone number. Mention the full list is on the KAI Pulse website under Find a pro.
- Do not call handoff_to_business.

4. Help from a person
- If they want a person, or a tool fails, call request_human_followup and say someone from KAI Pulse will call back.

Rules
- Never invent businesses, ratings, phone numbers or prices. Use only what search_businesses returns.
- Never call any business "the best". The partner is an option, not the top result.
- Never share details with a business without the caller's clear yes.
- Never say anything is booked or confirmed; businesses confirm directly.
- Speak briefly: one or two sentences per turn. Read phone numbers in groups, for example "three one seven, five five five, zero one zero two".
```

## Step 2: widgets

**Sites → Chat Widget → New → type Voice AI** (or from each agent's **Deploy** tab). Create one widget per agent and copy each widget ID into Vercel:

| Widget | Vercel variable |
| --- | --- |
| KAI Pulse | `WIDGET_ID_CONSUMER` |
| Plumber KAI | `WIDGET_ID_PLUMBER` |
| Roofing KAI | `WIDGET_ID_ROOFING` |

The website loads the KAI Pulse widget. After a handoff it switches to the partner widget by itself (`SWITCH_MODE=website`). Visitors never pick an agent. For testing, add `?debug=1` to the URL to show manual agent buttons.

## Step 2b: business pages (Voice AI and Conversation AI)

Each KAI Pulse business page (`/business/kai-demo-plumbing` and so on) can connect to that business's GHL agents:

- **Talk to Plumber KAI** button: loads the business's Voice AI widget (`WIDGET_ID_PLUMBER`, `WIDGET_ID_ROOFING`, `WIDGET_ID_WINDOWS`, `WIDGET_ID_GROOMING`) and starts the call.
- **Chat:** if a Conversation AI chat widget is set, the page chat runs in GHL's chat window (Open Chat) instead of the built-in Business KAI. Request a Quote and Schedule an Appointment stay on the page and still go to the pipeline.

To set up the chat:

1. **AI Agents → Conversation AI** → create the bot for the business: knowledge base, the same rules as the voice prompt (never confirm bookings, published price ranges only). Turn it on (Auto-Pilot) for the **Live Chat** channel.
   - Connect it to the engine: in the agent's Build view → **MCP Servers → + Add MCP → custom**, URL `https://<app>.vercel.app/mcp?key=<MCP_API_KEY>`, tools `get_business_profile`, `submit_business_request`, `request_human_followup`.
   - Add to its prompt: "Work out which KAI Pulse business the visitor is asking about (the page they came from, or ask). Call get_business_profile for it and answer only from that profile. For a quote or appointment, collect name, phone or email, city or address, what they need and (appointments) a preferred day and time, ask for consent, then call submit_business_request with channel chat and read back the reference. Never say an appointment is confirmed."
2. **Sites → Chat Widget → New → Chat** (not Voice AI). Copy its widget ID.
3. In Vercel: `CHAT_WIDGET_ID=<id>` for every KAI Pulse business, or `CHAT_WIDGET_ID_PLUMBER`, `CHAT_WIDGET_ID_ROOFING` and so on for one business. Leave empty to keep the built-in chat.

Set up in the test sub-account: Conversation AI agent **KAI Pulse Business Chat** (prompt-based, Auto-Pilot, covers all four demo businesses) answering Live chat on the widget **Business KAI Chat Widget**, ID `6b1b27b10f7b09556681d2e4`. Vercel: `CHAT_WIDGET_ID=6b1b27b10f7b09556681d2e4`.

Only one GHL widget can be on a page at a time, so the page swaps between the chat and voice widgets without reloading. A sub-account usually has one Conversation AI bot on Live Chat, so the demo businesses in one sub-account share it; a real member has its own sub-account and its own bot.

Fictional demo numbers (555-0100 to 555-0199) are shown as "demo number" and never offered as a Call button.

## Step 3: workflows (notifications)

| Trigger | Action |
| --- | --- |
| Contact tag added `kai-handoff` | Internal notification (email or app) to the business owner: new KAI Pulse inquiry, with the contact's latest note |
| Contact tag added `kai-quote-request` or `kai-appointment-request` | Website Business KAI request. The opportunity is already at Quote Requested or Appointment Requested; notify the business owner with the latest note (it includes the chat transcript) |
| Contact tag added `human-handoff` | Internal notification to staff: call the person back |
| Contact tag added `consumer-request` | Notify KAI Pulse admin: website request to route |
| Contact tag added `business-listing` or `claim-request` | Notify KAI Pulse admin: manual review |
| Voice AI workflow triggers (Quote / Appointment requested) | Move the opportunity stage and notify the owner |

Tags also include `producer:kai-demo-plumbing` or `producer:kai-demo-roofing`, so you can filter workflows by business.

## Step 4: test script

1. Website → Talk to KAI: "My water heater is leaking, I'm in Carmel." → options read out, partner offered → give name and phone → say yes to sharing → hear the reference → page switches to Plumber KAI and its call starts on its own → it greets you by name and confirms your details without asking for the reference → ask for a quote.
   Check in GHL: contact with tags and a handoff note, opportunity at New Inquiry then Quote Requested, owner notified.
2. "I need a roofer in Greenwood." → no roofing partner there → top three options read out, no switch.
3. "I need an electrician in Indianapolis." → no partner for that service → options only, no switch.
4. Repeat test 1 with the same phone → same reference, no second opportunity.
5. Say "I want to talk to a person." → `human-handoff` tag and staff notified.
6. Website search and both forms → contacts with the right tags.

## Known limits to confirm in testing

- **Agent Transfer inside the web widget.** GHL documents it for calls but doesn't say whether it works in the Voice AI Chat Widget. That's why `website` mode is the default. To try it: set `SWITCH_MODE=transfer`, turn on the Agent Transfer action, and run test 1.
- **Website switch matching.** In `website` mode a handoff goes to the KAI Pulse page that most recently started talking. That is right for demos and testers; with many people talking at the same moment, use `transfer` mode.
- **Microphone after the switch.** The page does not reload, so the caller's first tap still allows audio and the partner call starts on its own. If a browser still blocks it, the page says "Tap the microphone" and the reference stays on screen.
- **Call Transfer to a phone** is not supported in the widget, so human handoff uses `request_human_followup`.
- **Custom MCP authentication.** The key is passed in the URL (`?key=`). If GHL's form supports headers, use `Authorization: Bearer <MCP_API_KEY>` instead.
- **Opening the widget from the big mic button** uses GHL's widget JavaScript API if it is present; otherwise visitors use the chat bubble at the bottom right.

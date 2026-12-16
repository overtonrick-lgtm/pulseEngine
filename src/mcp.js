// MCP server: the engine behind every KAI agent in GHL.
//  - Consumer KAI (voice):     search_businesses, handoff_to_business, request_human_followup
//  - Business KAI voice + chat: get_business_profile, get_handoff_context,
//                               submit_business_request, request_human_followup
// GHL: Voice AI and Conversation AI agents -> MCP Servers -> custom MCP -> URL of /mcp.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { producers } from "./config.js";
import {
  searchBusinesses,
  handoffToBusiness,
  getHandoffContext,
  requestHumanFollowup,
  getBusinessProfile,
  submitAgentRequest,
  coverageName,
} from "./tools.js";

function asResult(data) {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
    isError: data?.ok === false,
  };
}

export function buildMcpServer() {
  const server = new McpServer({ name: "kai-pulse", version: "1.0.0" });
  const ids = producers.map((p) => `${p.id} (${p.name}, ${p.agent_name})`).join("; ");

  server.registerTool(
    "search_businesses",
    {
      title: "Search local businesses",
      description:
        `Find real local businesses for any service in ${coverageName()} (Google Places) with rating, reviews, phone, hours and website, and check which KAI Pulse partners can take the request right now. ` +
        "Call this once you know the service and the caller's city or ZIP. Follow the 'guidance' field when answering.",
      inputSchema: {
        service: z.string().describe("Service needed, e.g. 'plumber', 'roofing', 'electrician'"),
        location: z.string().describe("Caller's city and state or ZIP, e.g. 'Austin, TX', 'Carmel, IN' or '46220'"),
        need: z.string().optional().describe("Short description of the problem, e.g. 'leaking water heater'"),
        limit: z.number().int().min(1).max(10).optional().describe("How many options to return (default 5)"),
      },
    },
    async (args) => asResult(await searchBusinesses(args)),
  );

  server.registerTool(
    "handoff_to_business",
    {
      title: "Hand off to a KAI Pulse partner",
      description:
        "Send the caller's details to a KAI Pulse partner business and create the inquiry in the CRM. " +
        "Only call after the caller chose that partner AND agreed to share their details (consent=true). " +
        "Needs a phone number or email. After it succeeds, say the 'say' text and transfer to the agent named in 'transfer_to'. " +
        `Valid producer_id values: ${producers.map((p) => `${p.id} (${p.service})`).join(", ")}.`,
      inputSchema: {
        producer_id: z.string().describe("Partner id from search_businesses.kai_partners_available"),
        consent: z.boolean().describe("true only if the caller explicitly agreed to share their details"),
        name: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().optional(),
        location: z.string().optional().describe("City or ZIP"),
        need: z.string().optional().describe("What they need done"),
        urgency: z.string().optional().describe("e.g. emergency, this week, flexible"),
        preferred_timing: z.string().optional(),
        budget: z.string().optional(),
        summary: z.string().optional().describe("One or two sentence summary of the conversation so far"),
      },
    },
    async (args) => asResult(await handoffToBusiness(args)),
  );

  server.registerTool(
    "get_handoff_context",
    {
      title: "Get handoff context",
      description:
        "Used by partner agents (Plumber KAI, Roofing KAI) at the start of a conversation to load what the caller already told KAI Pulse. " +
        "Call it right away with only producer_id (your business): it returns the handoff that was just switched to you. " +
        "If nothing is found, ask for the reference or phone and call again with inquiry_id, phone or email.",
      inputSchema: {
        producer_id: z.string().optional().describe(`Your business. One of: ${ids}`),
        inquiry_id: z.string().optional().describe("Reference like KP-AB12CD"),
        phone: z.string().optional(),
        email: z.string().optional(),
      },
    },
    async (args) => asResult(await getHandoffContext(args)),
  );

  server.registerTool(
    "get_business_profile",
    {
      title: "Get the business profile",
      description:
        "Used by a business's own KAI (voice or chat) to load what it may say: services, published price ranges, hours, service area, FAQs and rules. " +
        "Call it at the start of the conversation with your producer_id, and again whenever you need a fact. Answer only from this profile. " +
        `KAI Pulse businesses: ${ids}. If you serve several businesses, pass the one the customer is contacting (business_name also works).`,
      inputSchema: {
        producer_id: z.string().optional().describe("Business id, e.g. kai-demo-plumbing"),
        business_name: z.string().optional().describe("Business or agent name if you don't know the id, e.g. 'KAI Demo Roofing' or 'Roofing KAI'"),
      },
    },
    async (args) => asResult(getBusinessProfile(args)),
  );

  server.registerTool(
    "submit_business_request",
    {
      title: "Send a quote or appointment request",
      description:
        "Send the customer's quote or appointment request to the business: creates the contact, a note and the opportunity at Quote Requested or Appointment Requested in the CRM, and notifies the team. " +
        "Collect name, phone or email, address or city, what they need and, for appointments, a preferred day and time. Ask for consent first. " +
        "After it succeeds, read the 'say' text (it has the reference). Never say an appointment is confirmed.",
      inputSchema: {
        producer_id: z.string().describe(`Business id. One of: ${producers.map((p) => p.id).join(", ")}`),
        type: z.enum(["quote", "appointment"]),
        consent: z.boolean().describe("true only if the customer agreed to send their details to the business"),
        name: z.string(),
        phone: z.string().optional(),
        email: z.string().optional(),
        location: z.string().optional().describe("Service address or city"),
        details: z.string().optional().describe("What they need, in their words"),
        preferred_time: z.string().optional().describe("Preferred day and time (appointments)"),
        summary: z.string().optional().describe("One or two sentence summary of the conversation"),
        channel: z.enum(["voice", "chat"]).optional().describe("voice for Voice AI calls, chat for Conversation AI"),
      },
    },
    async (args) => asResult(await submitAgentRequest(args)),
  );

  server.registerTool(
    "request_human_followup",
    {
      title: "Request a human follow-up",
      description:
        "When the caller asks for a person, or you cannot help, record a follow-up request so a team member calls them back. " +
        "Website voice calls cannot be transferred to a phone, so use this instead of a call transfer.",
      inputSchema: {
        name: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().optional(),
        reason: z.string().optional(),
        producer_id: z.string().optional(),
      },
    },
    async (args) => asResult(await requestHumanFollowup(args)),
  );

  return server;
}

// Stateless Streamable HTTP: a fresh server + transport per request.
export async function handleMcpRequest(req, res) {
  const server = buildMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}

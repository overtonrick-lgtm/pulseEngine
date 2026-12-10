(() => {
  const cfg = window.KAI_CONFIG || { widgets: {}, producers: [], services: [] };
  const $ = (sel) => document.querySelector(sel);

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  const stat = (k, state, v, sub) =>
    el("div", { class: "stat" }, el("div", { class: "k" }, k), el("div", { class: "v" }, el("span", { class: `dot ${state}` }), v), sub ? el("div", { class: "sub" }, sub) : null);

  // ---------- status ----------
  async function loadStatus() {
    let health = null;
    try {
      health = await (await fetch("/health")).json();
    } catch {}
    const w = cfg.widgets || {};
    const widgetCount = ["consumer", "plumber", "roofing"].filter((k) => w[k]).length;
    const demo = cfg.searchSource === "demo";
    const usage = health?.places_usage;
    $("#statGrid").replaceChildren(
      stat("Server", health?.ok ? "ok" : "bad", health?.ok ? "Online" : "Not reachable"),
      stat("Voice widgets", widgetCount === 3 ? "ok" : widgetCount ? "warn" : "bad", `${widgetCount} of 3 connected`, "KAI Pulse, Plumber KAI, Roofing KAI"),
      stat("Business search", demo ? "warn" : "ok", demo ? "Demo listings" : "Google Places", demo ? "Set GOOGLE_PLACES_API_KEY for live data" : usage ? `Today: ${usage.used ?? usage.count ?? 0} of ${usage.limit ?? "?"} calls` : null),
      stat("CRM", cfg.crm === "ghl" ? "ok" : "warn", cfg.crm === "ghl" ? "GoHighLevel" : "Dry run", cfg.crm === "ghl" ? "Contacts and opportunities are saved" : "Set GHL_PRIVATE_TOKEN to save leads"),
      stat("Agent switch", "ok", cfg.switchMode === "transfer" ? "GHL Agent Transfer" : "Website switch", cfg.switchMode === "transfer" ? "Same call moves to the partner" : `Partner call starts by itself ${cfg.switchDelaySeconds || 12}s after the handoff`),
      stat("Partners", cfg.producers.length ? "ok" : "warn", `${cfg.producers.length} KAI partner${cfg.producers.length === 1 ? "" : "s"}`, cfg.producers.map((p) => p.name).join(", ")),
    );
  }

  // ---------- agents ----------
  function agentLink(key, ref) {
    const qs = new URLSearchParams({ agent: key, debug: "1" });
    if (ref) qs.set("ref", ref);
    return `/voice?${qs}#ask`;
  }

  function loadAgents() {
    const cards = [
      { key: "consumer", name: "KAI Pulse", text: "Consumer assistant. Finds pros, reads options, hands plumbing and roofing to the partner." },
      ...cfg.producers.map((p) => ({ key: p.widget, name: p.agent_name, text: `Answers for ${p.name}. Pulls the handoff by reference or phone, then takes a quote or appointment request.` })),
    ];
    $("#agentGrid").replaceChildren(
      ...cards.map((c) => {
        const live = cfg.widgets?.[c.key];
        return el(
          "div",
          { class: "agent-card" },
          el("span", { class: live ? "badge" : "tag demo" }, live ? "Widget connected" : "No widget ID"),
          el("h3", {}, c.name),
          el("p", {}, c.text),
          el(
            "div",
            { class: "actions" },
            el("a", { class: "btn small primary", href: agentLink(c.key) }, `Talk to ${c.name}`),
            c.key !== "consumer" ? el("a", { class: "btn small ghost", href: agentLink(c.key, "KP-TEST01") }, "Open with a sample reference") : null,
          ),
        );
      }),
    );
  }

  // ---------- scenarios ----------
  const SCENARIOS = [
    {
      title: "Plumbing partner handoff",
      agent: "consumer",
      phrase: "My water heater is leaking, I'm in Carmel.",
      search: { service: "plumber", location: "Carmel", need: "water heater leaking" },
      expect: [
        "KAI reads two or three options, then offers KAI Demo Plumbing's assistant.",
        "Give a name and phone, say yes to sharing: KAI reads a reference like KP-AB12CD.",
        "The page shows 'Connecting you to Plumber KAI' and switches by itself.",
        "Plumber KAI confirms your details without asking again. Ask for a quote.",
        "In GHL: contact tagged kai-handoff with a note, opportunity at New Inquiry.",
      ],
    },
    {
      title: "Roofing partner handoff",
      agent: "consumer",
      phrase: "Hail damaged my roof, I'm in Fishers.",
      search: { service: "roofing", location: "Fishers", need: "hail damage" },
      expect: ["KAI offers KAI Demo Roofing's assistant.", "After consent the page switches to Roofing KAI with the reference."],
    },
    {
      title: "No partner in that area",
      agent: "consumer",
      phrase: "I need a roofer in Greenwood.",
      search: { service: "roofing", location: "Greenwood" },
      expect: ["Top three roofers read out with rating, reviews and phone.", "No partner offer and no switch."],
    },
    {
      title: "Service with no partner",
      agent: "consumer",
      phrase: "I need an electrician in Indianapolis.",
      search: { service: "electrician", location: "Indianapolis" },
      expect: ["Options only, no switch.", "KAI mentions the full list under Find a pro."],
    },
    {
      title: "Same caller again",
      agent: "consumer",
      phrase: "Repeat scenario 1 with the same phone number.",
      expect: ["Same reference number comes back.", "No second opportunity in GHL."],
    },
    {
      title: "Ask for a person",
      agent: "consumer",
      phrase: "I want to talk to a person.",
      expect: ["KAI asks for contact details and says someone will call back.", "In GHL: human-handoff tag, staff notified."],
    },
    {
      title: "Outside the area",
      agent: "consumer",
      phrase: "I need a plumber in Chicago.",
      search: { service: "plumber", location: "Chicago" },
      expect: ["KAI says this version only covers Central Indiana."],
    },
    {
      title: "Website search and forms",
      phrase: "Use Find a pro, Request a service and List your business on the home page.",
      link: "/voice#find",
      expect: ["Search shows options and the partner card.", "Forms create contacts tagged consumer-request or business-listing."],
    },
  ];

  function loadScenarios() {
    $("#scenarioList").replaceChildren(
      ...SCENARIOS.map((s, i) =>
        el(
          "div",
          { class: "scenario" },
          el("span", { class: "n" }, i + 1),
          el(
            "div",
            {},
            el("h3", {}, s.title),
            el(
              "div",
              { class: "phrase" },
              el("span", {}, `"${s.phrase}"`),
              el("button", { type: "button", onclick: (e) => copy(s.phrase, e.currentTarget) }, "Copy"),
            ),
            el("ul", {}, s.expect.map((x) => el("li", {}, x))),
            el(
              "div",
              { class: "actions" },
              s.agent ? el("a", { class: "btn small primary", href: agentLink(s.agent) }, "Open KAI Pulse") : null,
              s.link ? el("a", { class: "btn small primary", href: s.link }, "Open the site") : null,
              s.search ? el("button", { class: "btn small ghost", type: "button", onclick: () => runPreset(s.search) }, "Preview the search") : null,
            ),
          ),
        ),
      ),
    );
  }

  async function copy(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = "Copied";
      setTimeout(() => (btn.textContent = "Copy"), 1500);
    } catch {}
  }

  // ---------- inspector ----------
  const services = cfg.services?.length ? cfg.services : [{ key: "plumber", label: "Plumber" }, { key: "roofing", label: "Roofing" }];
  $("#inspectService").replaceChildren(...services.map((s) => el("option", { value: s.key }, s.label)));
  const partnerServices = new Set(cfg.producers.map((p) => p.service));
  $("#svcRows").replaceChildren(
    ...services.map((s) => el("tr", {}, el("td", {}, s.label), el("td", {}, el("code", {}, s.key)), el("td", {}, partnerServices.has(s.key) ? "Yes" : "No"))),
  );

  function runPreset(q) {
    const f = $("#inspectForm");
    f.service.value = q.service;
    f.location.value = q.location || "";
    f.need.value = q.need || "";
    $("#inspect").scrollIntoView({ behavior: "smooth" });
    f.requestSubmit();
  }

  $("#inspectForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const out = $("#inspectOut");
    const qs = new URLSearchParams({ service: f.service.value, location: f.location.value.trim() });
    if (f.need.value.trim()) qs.set("need", f.need.value.trim());
    out.replaceChildren(el("p", { class: "status" }, "Searching..."));
    try {
      const res = await fetch(`/api/search?${qs}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Search failed");
      const partners = data.kai_partners_available || [];
      out.replaceChildren(
        el(
          "p",
          { class: "status" },
          `${data.options.length} options · source: ${data.source || "?"} · ` +
            (partners.length ? `partner: ${partners.map((p) => `${p.name} (${p.agent_name})`).join(", ")}` : "no partner, no switch"),
        ),
        el("div", { class: "guidance" }, el("strong", {}, "Guidance KAI follows: "), data.guidance || "none"),
        el(
          "ol",
          { class: "results", style: "margin-top:14px" },
          data.options.slice(0, 6).map((r) =>
            el(
              "li",
              { class: `result${r.kai_available ? " kai" : ""}` },
              r.kai_available ? el("span", { class: "tag kai" }, "Business KAI") : null,
              el("h3", {}, r.name),
              el("div", { class: "meta" }, `${r.rating ?? "-"} ★ · ${r.reviews} reviews · score ${r.score}`),
              el("div", { class: "meta" }, [r.address, r.phone].filter(Boolean).join(" · ")),
            ),
          ),
        ),
        el("details", {}, el("summary", { class: "fine", style: "margin-top:12px;cursor:pointer" }, "Raw JSON (what the MCP tool returns)"), el("pre", { class: "json" }, JSON.stringify(data, null, 2))),
      );
    } catch (err) {
      out.replaceChildren(el("p", { class: "status error" }, err.message));
    }
  });

  loadStatus();
  loadAgents();
  loadScenarios();
})();

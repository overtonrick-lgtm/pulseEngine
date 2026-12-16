// Find where the person wants to search, anywhere in the US.
// Returns one of:
//   { query, label }  a place to search near ("Austin, TX", "78701", "Carmel")
//   { near_me: true } they said "near me" / "nearby" (the browser may send coordinates)
//   null              no place mentioned
// Google Places resolves the query itself, so we only have to find it in the text.

export const STATES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
  CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas",
  KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts",
  MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico",
  NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota",
  TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington",
  WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", PR: "Puerto Rico",
};
const STATE_NAMES = Object.entries(STATES).map(([abbr, name]) => [name.toLowerCase(), abbr]);

// Big and well-known places people often type without a state.
const KNOWN = [
  "New York City", "Los Angeles", "San Francisco", "San Diego", "San Antonio", "San Jose", "Las Vegas",
  "Salt Lake City", "Kansas City", "Oklahoma City", "St. Louis", "St Louis", "New Orleans", "Fort Worth",
  "Chicago", "Houston", "Phoenix", "Philadelphia", "Dallas", "Austin", "Jacksonville", "Columbus",
  "Charlotte", "Indianapolis", "Seattle", "Denver", "Washington DC", "Boston", "Nashville", "Detroit",
  "Portland", "Memphis", "Louisville", "Baltimore", "Milwaukee", "Albuquerque", "Tucson", "Fresno",
  "Sacramento", "Atlanta", "Miami", "Orlando", "Tampa", "Raleigh", "Minneapolis", "Cleveland",
  "Pittsburgh", "Cincinnati", "Brooklyn", "Queens", "Manhattan", "Honolulu", "Anchorage", "Boise",
  "Omaha", "Richmond", "Buffalo", "Scottsdale", "Plano", "Irvine", "Carmel", "Fishers", "Noblesville",
  "Westfield", "Zionsville", "Greenwood", "Anderson", "Indy",
];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const KNOWN_RE = new RegExp(`\\b(${[...KNOWN].sort((a, b) => b.length - a.length).map(escapeRe).join("|")})\\b`, "i");

// Words that follow "in"/"near" but are not places ("a leak in my kitchen").
const NOT_PLACE = new Set([
  "my", "the", "a", "an", "our", "your", "his", "her", "their", "this", "that", "it", "need", "kitchen",
  "bathroom", "basement", "attic", "house", "home", "yard", "garage", "roof", "wall", "ceiling", "office",
  "town", "area", "general", "person", "advance", "time", "progress", "case", "order", "about", "under",
  "here", "there", "me", "us", "you", "front", "back", "between", "less", "stock", "business", "charge",
]);
const STOP_AFTER = /\s+(?:for|that|who|which|with|to|and|please|asap|today|tomorrow|tonight|now|open|near|who's|area)\b.*$/i;

function tidy(s) {
  return s.replace(/[.?!;:]+$/, "").replace(/\s{2,}/g, " ").trim();
}

function titleCase(s) {
  return s.replace(/\b([a-z])([a-z]*)/g, (m, a, b) => a.toUpperCase() + b);
}

export function parseLocation(text = "") {
  const t = String(text);
  const low = t.toLowerCase();

  // ZIP code (5 digits, optionally ZIP+4)
  const zip = t.match(/\b(\d{5})(?:-\d{4})?\b/)?.[1];
  if (zip) return { query: zip, label: zip };

  // "City, ST" or "City ST" with a state abbreviation
  const abbr = t.match(/\b([A-Z][a-zA-Z.'-]+(?:\s+[A-Z][a-zA-Z.'-]+){0,3}),?\s+([A-Z]{2})\b/);
  if (abbr && STATES[abbr[2]] && !/^(I|In|Near|Around|From)$/.test(abbr[1])) {
    const city = abbr[1].replace(/^(?:in|near|around|from)\s+/i, "");
    return { query: `${city}, ${abbr[2]}`, label: `${city}, ${abbr[2]}` };
  }

  // "near me", "nearby", "around here", "close to me"
  if (/\b(near me|nearby|near by|around me|around here|close to me|close by|in my area|my area|local(ly)? to me)\b/.test(low)) {
    // A city named as well wins ("plumber near me in Austin")
    const named = t.match(KNOWN_RE);
    if (named) return knownPlace(named[1]);
    return { near_me: true };
  }

  // "in/near/around <place>" (any case), stopping at the next clause
  const m = t.match(/\b(?:in|near|around|from|at|of)\s+([A-Za-z][A-Za-z.,' -]{1,60})/);
  if (m) {
    let place = tidy(m[1].replace(STOP_AFTER, ""));
    const first = place.split(/\s+/)[0].toLowerCase();
    if (place && !NOT_PLACE.has(first) && place.length >= 3) {
      // "Austin Texas" -> "Austin, TX"
      for (const [name, ab] of STATE_NAMES) {
        const re = new RegExp(`^(.+?),?\\s+${escapeRe(name)}$`, "i");
        const mm = place.match(re);
        if (mm) return { query: `${titleCase(mm[1])}, ${ab}`, label: `${titleCase(mm[1])}, ${ab}` };
        if (place.toLowerCase() === name) return { query: STATES[ab], label: STATES[ab] };
      }
      place = place.replace(/,.*$/, "").split(/\s+/).slice(0, 4).join(" ");
      if (/^(indy)$/i.test(place)) return { query: "Indianapolis, IN", label: "Indianapolis, IN" };
      return { query: titleCase(place), label: titleCase(place) };
    }
  }

  // A well-known city anywhere in the text
  const named = t.match(KNOWN_RE);
  if (named) return knownPlace(named[1]);
  return null;
}

function knownPlace(name) {
  if (/^indy$/i.test(name)) return { query: "Indianapolis, IN", label: "Indianapolis, IN" };
  const label = titleCase(name.toLowerCase()).replace(/\bDc\b/, "DC").replace(/\bSt\b/, "St.");
  return { query: label, label };
}

// Sitemap for search engines, built fresh from the database.
// Lists the home page, the legal pages, every artist page with at least one live release, and the smart link of every live release.
// Only public, live music is listed (the same data anyone can already see). If the database cannot be reached,
// the basic pages are still served, so Google never gets an error.
const fs = require("fs");
const path = require("path");

const SITE = "https://blakkstonemusic.com";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ARTIST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const BASIC = [
  { loc: `${SITE}/`, changefreq: "weekly", priority: "1.0" },
  { loc: `${SITE}/?faq`, changefreq: "monthly", priority: "0.7" },
  { loc: `${SITE}/?legal=terms`, changefreq: "yearly", priority: "0.3" },
  { loc: `${SITE}/?legal=privacy`, changefreq: "yearly", priority: "0.3" },
];

let keys = null;
function supabase() {
  if (!keys) {
    const html = fs.readFileSync(path.join(process.cwd(), "index.html"), "utf8");
    keys = { url: (html.match(/const SB_URL='([^']+)'/) || [])[1], key: (html.match(/const SB_KEY='([^']+)'/) || [])[1] };
  }
  return keys;
}

const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const day = (d) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : "");

async function liveRows() {
  const p = supabase();
  if (!p.url || !p.key) throw new Error("no keys");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetch(`${p.url}/rest/v1/public_artist_releases?status=eq.live&select=artist_id,artist_name,release_id,release_date&order=release_date.desc&limit=5000`,
      { headers: { apikey: p.key, Authorization: `Bearer ${p.key}` }, signal: ctl.signal });
    if (!r.ok) throw new Error("lookup " + r.status);
    const rows = await r.json();
    return Array.isArray(rows) ? rows : [];
  } finally { clearTimeout(timer); }
}

// Extra artists under Artist+ and Label accounts have their own page (?artist=account&name=…). Without them the
// sitemap would list only each account's main artist. A failure here leaves the rest of the sitemap as it is.
async function rosterRows() {
  const p = supabase();
  const get = async (q) => {
    const r = await fetch(`${p.url}/rest/v1/${q}`, { headers: { apikey: p.key, Authorization: `Bearer ${p.key}` }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error("lookup " + r.status);
    return r.json();
  };
  const [releases, profiles] = await Promise.all([
    get("public_release_artists?select=release_id,artist_id,artist_key&limit=5000"),
    get("public_roster_profiles?select=artist_id,name_key,name&limit=5000"),
  ]);
  return { releases, profiles };
}

function rosterUrls(rows, roster) {
  if (!roster) return [];
  const live = new Map(rows.map((r) => [String(r.release_id), r]));
  const names = new Map((roster.profiles || []).map((a) => [`${a.artist_id}|${a.name_key}`, String(a.name || "").trim()]));
  const out = new Map();
  for (const x of roster.releases || []) {
    const r = live.get(String(x.release_id));
    if (!r || !ARTIST_ID.test(String(x.artist_id || ""))) continue;
    const name = names.get(`${x.artist_id}|${x.artist_key}`);
    if (!name || x.artist_key === String(r.artist_name || "").trim().toLowerCase()) continue;
    const loc = `${SITE}/?artist=${encodeURIComponent(x.artist_id)}&name=${encodeURIComponent(name)}`;
    out.set(loc, { loc, changefreq: "weekly", priority: "0.7" });
  }
  return [...out.values()];
}

function build(rows, roster) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = BASIC.slice();
  const artists = new Map();
  for (const r of rows) {
    if (!r || !ARTIST_ID.test(String(r.artist_id || ""))) continue;
    const d = day(r.release_date);
    const cur = artists.get(r.artist_id);
    if (cur === undefined || (d && d > cur)) artists.set(r.artist_id, d);
  }
  for (const [id, d] of artists) urls.push({ loc: `${SITE}/?artist=${encodeURIComponent(id)}`, changefreq: "weekly", priority: "0.8", lastmod: d && d <= today ? d : "" });
  const seen = new Set();
  for (const r of rows) {
    const id = String((r && r.release_id) || "");
    if (!UUID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const d = day(r.release_date);
    urls.push({ loc: `${SITE}/?link=${id}`, changefreq: "monthly", priority: "0.6", lastmod: d && d <= today ? d : "" });
  }
  urls.push(...rosterUrls(rows, roster));
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + urls.map((u) => `  <url><loc>${xmlEsc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ""}<changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`).join("\n")
    + "\n</urlset>\n";
}

module.exports = async (req, res) => {
  let rows = [];
  try { rows = await liveRows(); } catch (e) { rows = []; }
  let roster = null;
  try { if (rows.length) roster = await rosterRows(); } catch (e) { roster = null; }
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
  res.end(build(rows, roster));
};
module.exports._build = build;

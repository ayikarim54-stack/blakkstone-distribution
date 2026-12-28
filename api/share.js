// Share preview for smart links and artist pages.
// Chat apps and social sites read the page's <meta> tags to build the preview card. The site is one page, so every
// link used to show the same generic card. This function serves the same page with the tags filled in for the
// release or artist in the link. People still get the normal app. If anything goes wrong, the plain page is served.
const fs = require("fs");
const path = require("path");

const SITE = "https://blakkstonemusic.com";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ARTIST_ID = /^[A-Za-z0-9_-]{1,64}$/;

let cached = null;
function page() {
  if (!cached) {
    const html = fs.readFileSync(path.join(process.cwd(), "index.html"), "utf8");
    const url = (html.match(/const SB_URL='([^']+)'/) || [])[1];
    const key = (html.match(/const SB_KEY='([^']+)'/) || [])[1];
    cached = { html, url, key };
  }
  return cached;
}

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const clip = (s, n) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

async function rest(p, q) {
  const r = await fetch(`${p.url}/rest/v1/${q}`, { headers: { apikey: p.key, Authorization: `Bearer ${p.key}` } });
  if (!r.ok) throw new Error("lookup " + r.status);
  return r.json();
}

function setMeta(html, attr, name, value) {
  const re = new RegExp(`<meta ${attr}="${name}" content="[^"]*"\\s*/?>`);
  const tag = `<meta ${attr}="${name}" content="${esc(value)}"/>`;
  return re.test(html) ? html.replace(re, () => tag) : html.replace("</head>", () => tag + "\n</head>");
}

function withTags(html, t) {
  let h = html.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(t.title)}</title>`);
  h = setMeta(h, "name", "description", t.desc);
  h = setMeta(h, "property", "og:title", t.title);
  h = setMeta(h, "property", "og:description", t.desc);
  h = setMeta(h, "property", "og:url", t.url);
  h = setMeta(h, "property", "og:type", t.type || "music.song");
  h = setMeta(h, "property", "og:site_name", "Blakkstone Music");
  h = setMeta(h, "name", "twitter:title", t.title);
  h = setMeta(h, "name", "twitter:description", t.desc);
  if (t.image) {
    h = setMeta(h, "property", "og:image", t.image);
    h = setMeta(h, "name", "twitter:image", t.image);
    h = setMeta(h, "property", "og:image:alt", t.alt);
    h = setMeta(h, "name", "twitter:image:alt", t.alt);
    h = h.replace(/<meta property="og:image:(width|height|type)" content="[^"]*"\s*\/?>\s*/g, "");
    h = setMeta(h, "name", "twitter:card", "summary_large_image");
  }
  // The page tells search engines the home page is the real address; a release page should not claim that.
  h = h.replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => `<link rel="canonical" href="${esc(t.url)}"/>`);
  return h;
}


// Chat apps ignore preview images that are too big, and artists upload print-size cover art (some are over 10 MB).
// Big images go through Vercel's image resizer, which hands back a small copy of the same picture. Small ones are used as they are.
const BIG = 1500 * 1024;
async function previewImage(u) {
  if (!u) return "";
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 2500);
    const r = await fetch(u, { method: "HEAD", signal: ctl.signal });
    clearTimeout(timer);
    const size = Number(r.headers.get("content-length") || 0);
    if (!r.ok || size <= BIG) return u;
    return `${SITE}/_vercel/image?url=${encodeURIComponent(u)}&w=800&q=75`;
  } catch (e) { return u; }
}

const https = (u) => (typeof u === "string" && /^https:\/\//i.test(u) ? u : "");

// The FAQ and legal pages: each names itself as the real address, matching the sitemap.
const has = (q, k) => Object.prototype.hasOwnProperty.call(q, k);
const INFO = {
  faq: { query: "faq", title: "FAQ | Blakkstone Music", desc: "Answers about releasing your music with Blakkstone Music: plans, payments, stores and royalties." },
  terms: { query: "legal=terms", title: "Terms of Service | Blakkstone Music", desc: "The terms for using Blakkstone Music distribution." },
  privacy: { query: "legal=privacy", title: "Privacy Policy | Blakkstone Music", desc: "How Blakkstone Music collects, uses and protects your information." },
};
function infoTags(q) {
  // Same order as the app: a release or artist in the link comes first, then the FAQ, then a legal page.
  if (q.link || q.artist) return null;
  const k = has(q, "faq") ? "faq" : q.legal ? (q.legal === "privacy" ? "privacy" : "terms") : "";
  if (!k) return null;
  const t = INFO[k];
  return { title: t.title, desc: t.desc, url: `${SITE}/?${t.query}`, type: "website" };
}

// An extra artist under an Artist+ or Label account: their own releases, photo and address (the same ones their page shows).
async function rosterTags(id, asked, key, list, p) {
  const where = `artist_id=eq.${encodeURIComponent(id)}`;
  const owned = await rest(p, `public_release_artists?${where}&artist_key=eq.${encodeURIComponent(key)}&select=release_id`);
  const ids = new Set((owned || []).map((r) => r.release_id));
  const mine = list.filter((r) => ids.has(r.release_id));
  if (!mine.length) return null;
  let a = null;
  try {
    const prof = await rest(p, `public_roster_profiles?${where}&name_key=eq.${encodeURIComponent(key)}&select=name,bio,avatar_url&limit=1`);
    a = (prof && prof[0]) || null;
  } catch (e) { a = null; }
  const name = String((a && a.name) || asked).trim();
  const bio = a ? String(a.bio || "").trim() : "";
  const listen = `${mine.length} ${mine.length === 1 ? "release" : "releases"}, including “${mine[0].title}”.`;
  return {
    title: clip(`${name} on Blakkstone Music`, 90),
    desc: clip(bio || `Listen to ${name}: ${listen}`, 200),
    url: `${SITE}/?artist=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}`,
    image: await previewImage(https(a && a.avatar_url) || https(mine[0].artwork_url)),
    alt: clip(`${name} on Blakkstone Music`, 120),
  };
}

async function tagsFor(q, p) {
  if (q.link && UUID.test(q.link)) {
    const rows = await rest(p, `public_release_links?id=eq.${q.link}&select=title,artist,artwork_url,status,genre&limit=1`);
    const r = rows && rows[0];
    if (!r || !r.title) return null;
    const live = r.status === "live";
    const by = r.artist ? ` by ${r.artist}` : "";
    return {
      title: clip(`${r.title}${by}`, 90),
      desc: clip(live ? `Listen to “${r.title}”${by} on Spotify, Apple Music, Boomplay and more.` : `“${r.title}”${by} is coming soon. Distributed by Blakkstone Music.`, 200),
      url: `${SITE}/?link=${q.link}`,
      image: await previewImage(https(r.artwork_url)),
      alt: clip(`Cover art for ${r.title}${by}`, 120),
    };
  }
  if (q.artist && ARTIST_ID.test(q.artist)) {
    const rows = await rest(p, `public_artist_releases?artist_id=eq.${encodeURIComponent(q.artist)}&select=release_id,artist_name,avatar_url,artwork_url,title,status&order=release_date.desc&limit=50`);
    const list = (rows || []).filter((r) => r.status !== "rejected" && r.status !== "takendown");
    if (!list.length) {
      // A paid artist with no release yet still has a page: use their name, photo and bio.
      const prof = await rest(p, `public_artist_profiles?artist_id=eq.${encodeURIComponent(q.artist)}&select=artist_name,avatar_url,bio,location,genre&limit=1`);
      const a = prof && prof[0];
      const pname = a && String(a.artist_name || "").trim();
      if (!pname) return null;
      if (q.name && String(q.name).trim().toLowerCase() !== pname.toLowerCase()) return null;
      const meta = [a.location, a.genre].map((x) => String(x || "").trim()).filter(Boolean).join(" · ");
      return {
        title: clip(`${pname} on Blakkstone Music`, 90),
        desc: clip(a.bio ? a.bio : `${pname}${meta ? ` (${meta})` : ""}. Music coming soon on Blakkstone Music.`, 200),
        url: `${SITE}/?artist=${encodeURIComponent(q.artist)}`,
        image: await previewImage(https(a.avatar_url)),
        alt: clip(`${pname} on Blakkstone Music`, 120),
      };
    }
    const key = String(q.name || "").trim().toLowerCase();
    if (key && key !== String(list[0].artist_name || "").trim().toLowerCase()) return rosterTags(q.artist, String(q.name).trim(), key, list, p);
    const name = (q.name && String(q.name).trim()) || list[0].artist_name || "";
    if (!name) return null;
    // A label account's link names one of its artists: count only that artist's releases (as the page does).
    const lc = (x) => String(x || "").trim().toLowerCase();
    const mine = q.name ? list.filter((r) => lc(r.artist_name) === lc(name)) : [];
    const shown = mine.length ? mine : list;
    const first = shown[0];
    // City, genre, bio and photo belong to the account's own artist, so they are used only when the link is about that artist.
    let a = null;
    try {
      const prof = await rest(p, `public_artist_profiles?artist_id=eq.${encodeURIComponent(q.artist)}&select=artist_name,avatar_url,bio,location,genre&limit=1`);
      if (prof && prof[0] && (!q.name || lc(prof[0].artist_name) === lc(name))) a = prof[0];
    } catch (e) { a = null; }
    const genre = a ? String(a.genre || "").trim() : "", city = a ? String(a.location || "").trim() : "";
    const who = genre && city ? `${genre} artist from ${city}.` : genre ? `${genre} artist.` : city ? `Artist from ${city}.` : "";
    const listen = `${shown.length} ${shown.length === 1 ? "release" : "releases"}, including “${first.title}”.`;
    const bio = a ? String(a.bio || "").trim() : "";
    return {
      title: clip(`${name} on Blakkstone Music`, 90),
      desc: clip(bio ? [who, bio].filter(Boolean).join(" ") : [who || `Listen to ${name}:`, listen].join(" "), 200),
      url: `${SITE}/?artist=${encodeURIComponent(q.artist)}`,
      image: await previewImage(https(a && a.avatar_url) || https(first.artwork_url) || https(first.avatar_url)),
      alt: clip(`${name} on Blakkstone Music`, 120),
    };
  }
  return null;
}

module.exports = async (req, res) => {
  let p;
  try { p = page(); }
  catch (e) {
    // Could not read the page file: send the visitor to the normal page. "nr=1" stops the rewrite from sending them back here.
    const qs = new URL(req.url, SITE).searchParams; qs.set("nr", "1");
    res.statusCode = 302; res.setHeader("Location", "/?" + qs.toString()); res.end(); return;
  }
  let html = p.html;
  try {
    const q = req.query || Object.fromEntries(new URL(req.url, SITE).searchParams);
    const t = infoTags(q) || (p.url && p.key ? await tagsFor(q, p) : null);
    if (t) html = withTags(p.html, t);
  } catch (e) { /* any problem: serve the plain page */ }
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=3600");
  res.end(html);
};

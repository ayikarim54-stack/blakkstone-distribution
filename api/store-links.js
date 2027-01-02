// Finds a release's Apple Music and Deezer pages from its UPC, for Admin > Store links.
// Both stores answer a UPC lookup without an account, but not straight from a browser, so this asks them.
// Only the admin may use it: the caller's sign-in is checked with the database first. Nothing is saved here.
const fs = require("fs");
const path = require("path");

let cached = null;
function config() {
  if (!cached) {
    const html = fs.readFileSync(path.join(process.cwd(), "index.html"), "utf8");
    cached = {
      url: (html.match(/const SB_URL='([^']+)'/) || [])[1],
      key: (html.match(/const SB_KEY='([^']+)'/) || [])[1],
    };
  }
  return cached;
}

async function getJson(url, options) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(url, Object.assign({ signal: ctl.signal }, options));
    if (!r.ok) throw new Error("status " + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
}

async function isAdmin(token) {
  const c = config();
  try {
    return (await getJson(`${c.url}/rest/v1/rpc/blk_is_admin`, {
      method: "POST",
      headers: { apikey: c.key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: "{}",
    })) === true;
  } catch (e) { return false; }
}

// The same barcode is written with 12 digits or with a 0 in front.
function otherForm(upc) {
  if (upc.length === 12) return "0" + upc;
  if (upc.length === 13 && upc[0] === "0") return upc.slice(1);
  return null;
}

async function deezer(upc) {
  for (const code of [upc, otherForm(upc)].filter(Boolean)) {
    const d = await getJson(`https://api.deezer.com/album/upc:${code}`);
    if (d && d.error) { if (d.error.code !== 800) throw new Error("deezer " + d.error.code); continue; } // 800 = no such album
    if (d && /^https:\/\/www\.deezer\.com\//.test(d.link || "")) {
      return { url: d.link, title: String(d.title || ""), artist: String((d.artist && d.artist.name) || "") };
    }
  }
  return null;
}

async function apple(upc) {
  const tries = [[upc, "us"], [upc, "gh"], [otherForm(upc), "us"]].filter((t) => t[0]);
  for (const [code, country] of tries) {
    const d = await getJson(`https://itunes.apple.com/lookup?upc=${code}&country=${country}`);
    const hit = ((d && d.results) || []).find((x) => /^https:\/\/(music|itunes)\.apple\.com\//.test(x.collectionViewUrl || ""));
    if (hit) {
      const u = new URL(hit.collectionViewUrl);
      u.searchParams.delete("uo");
      return { url: u.toString(), title: String(hit.collectionName || ""), artist: String(hit.artistName || "") };
    }
  }
  return null;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Use POST" });
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token || !(await isAdmin(token))) return res.status(403).json({ ok: false, error: "Only the admin can do this" });
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = null; } }
  const upc = String((body && body.upc) || "").replace(/[\s-]/g, "");
  if (!/^\d{12,14}$/.test(upc)) return res.status(400).json({ ok: false, error: "This UPC is not 12 to 14 digits" });
  const [a, d] = await Promise.allSettled([apple(upc), deezer(upc)]);
  const failed = [];
  if (a.status === "rejected") { failed.push("Apple Music"); console.error("apple lookup:", a.reason && a.reason.message); }
  if (d.status === "rejected") { failed.push("Deezer"); console.error("deezer lookup:", d.reason && d.reason.message); }
  return res.status(200).json({ ok: true, apple: a.status === "fulfilled" ? a.value : null, deezer: d.status === "fulfilled" ? d.value : null, failed });
};

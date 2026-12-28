// Runs before the static page is served. Requests for a smart link or an artist page (/?link=… or /?artist=…) are handed to
// api/share.js (as are the FAQ and legal pages, /?faq and /?legal=…, so each can name its own address), which returns the same page with the right preview tags. Everything else passes straight through.
// (A plain rewrite rule cannot do this: the home page is a static file, and static files are served before rewrites.)
export const config = { matcher: ["/"] };

export default function middleware(request) {
  const url = new URL(request.url);
  const p = url.searchParams;
  if (["link", "artist", "faq", "legal"].some((k) => p.has(k)) && !p.has("nr")) {
    const to = new URL("/api/share" + url.search, url.origin);
    return new Response(null, { headers: { "x-middleware-rewrite": to.toString() } });
  }
  return new Response(null, { headers: { "x-middleware-next": "1" } });
}

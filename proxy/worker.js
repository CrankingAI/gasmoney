// gasmoney.dev → App Service Builder. Builder's preview has no custom domains, so this Worker
// serves the domain and fetches from the Builder app's service URL (env.ORIGIN).
// The site is static: only GET and HEAD are passed through, and responses are cached briefly.
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.hostname.startsWith("www.")) {
      url.hostname = url.hostname.slice(4);
      return Response.redirect(url.toString(), 301);
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      return new Response("method not allowed\n", { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const origin = new URL(env.ORIGIN);
    // Assign parts onto the origin: never resolve the request path as a URL, or
    // "//evil.example/x" would become a scheme-relative fetch of another host.
    const upstream = new URL(origin);
    upstream.pathname = url.pathname;
    upstream.search = url.search;
    if (upstream.host !== origin.host) return new Response("bad request\n", { status: 400 });
    const res = await fetch(upstream, {
      method: req.method,
      headers: { Accept: req.headers.get("Accept") ?? "*/*", "Accept-Encoding": req.headers.get("Accept-Encoding") ?? "gzip" },
      redirect: "manual",
      cf: { cacheEverything: true, cacheTtl: 300 },
    });
    const headers = new Headers(res.headers);
    const loc = headers.get("Location");
    if (loc) {
      const l = new URL(loc, upstream);
      if (l.host === origin.host) headers.set("Location", `https://${url.host}${l.pathname}${l.search}`);
    }
    headers.set("Strict-Transport-Security", "max-age=31536000");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Frame-Options", "DENY");
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    headers.delete("Set-Cookie");
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  },
};

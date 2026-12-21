/**
 * share-worker.js — Cloudflare Worker for premium.nihongomocktest.com.
 *
 * It does two jobs:
 *
 * 1. SHARE LINKS  (https://<domain>/?t=<testId>)
 *    Makes a shared mock-test link show the TEST'S NAME in WhatsApp /
 *    Messenger / Telegram / Google Classroom previews. Previewer bots get
 *    a tiny page whose <meta> tags carry the test name; they are NEVER
 *    redirected (they follow redirects and would report the login page's
 *    title). A real person's browser (Sec-Fetch-Dest: document) gets a 302
 *    to the exam page ON THIS SAME DOMAIN, so login/access checks are
 *    completely unchanged.
 *
 * 2. THE WHOLE SITE ON THIS DOMAIN  (every other address)
 *    Every other request is fetched from the GitHub Pages site (SITE_URL)
 *    and passed back unchanged, so students stay on
 *    premium.nihongomocktest.com the whole time (login, exam, result,
 *    review…). Deploys stay exactly the same: git push → GitHub Pages.
 *    Supabase is called by the browser directly, never through here.
 *    Redirects that GitHub Pages sends (e.g. adding a trailing "/") are
 *    rewritten back to this domain.
 *
 * Worker variables (Settings → Variables and Secrets):
 *   SUPABASE_URL       https://pdirimwbisdeustcxazy.supabase.co
 *   SUPABASE_ANON_KEY  the public anon key (same one in js/config.js)
 *   SITE_URL           the GitHub Pages site, no trailing slash:
 *                      https://nmt-567.github.io/jft-mock-tests
 *   PROXY_SITE         optional. Set to "off" to go back to the old
 *                      behaviour (redirect people to SITE_URL itself).
 *   MAIN_SITE_URL      optional. Where every NON-exam address on this
 *                      domain is sent. Default https://nihongomocktest.com
 *   EXAM_ONLY          optional. Set to "off" to let every page of the
 *                      site open on this domain again (dashboard, admin…).
 *
 * EXAM-ONLY DOMAIN: this domain only serves the shared-exam journey —
 * share link → login → exam → result → review (+ the files those pages
 * load). Anything else (home page, dashboard, admin, other pages) is
 * redirected to MAIN_SITE_URL.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Pages a shared-link student needs. Everything else that is a page
// (ends in .html, or is a folder like "/" or "/admin/") is sent away.
const EXAM_PAGES = new Set(["/exam.html", "/login.html", "/result.html", "/review.html", "/access-denied.html"]);
// Folders that are never served on this domain, even their files.
const BLOCKED_PREFIXES = ["/admin", "/supabase/", "/cloudflare/", "/.git"];

function isAllowedOnExamDomain(pathname) {
  const path = pathname.toLowerCase();
  if (BLOCKED_PREFIXES.some((p) => path === p || path.startsWith(p.endsWith("/") ? p : p + "/") || path.startsWith(p + "."))) return false;
  if (EXAM_PAGES.has(path)) return true;
  const last = path.split("/").pop();
  if (!last || last.endsWith(".html") || last.endsWith(".htm") || !last.includes(".")) return false; // other pages / folders
  return true; // css, js, images, audio, fonts, manifest, service worker…
}

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Request headers worth passing on to GitHub Pages (caching + ranges for audio).
const FORWARD_HEADERS = ["accept", "accept-language", "range", "if-none-match", "if-modified-since", "user-agent"];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const upstream = (env.SITE_URL || "").replace(/\/$/, "");
    const proxyOn = String(env.PROXY_SITE || "").toLowerCase() !== "off" && !!upstream;
    // Where the real pages live for the visitor: this domain when the
    // site is proxied, otherwise the GitHub Pages address.
    const publicBase = proxyOn ? url.origin : upstream;

    const testId = (url.searchParams.get("t") || "").trim();
    if (url.pathname === "/" && UUID_RE.test(testId)) {
      return shareLink(request, env, url, testId, publicBase);
    }

    if (!proxyOn) {
      // Old behaviour: anything that isn't a share link goes to the site.
      return Response.redirect(upstream || "/", 302);
    }
    const examOnly = String(env.EXAM_ONLY || "").toLowerCase() !== "off";
    if (examOnly && !isAllowedOnExamDomain(url.pathname)) {
      const mainSite = (env.MAIN_SITE_URL || "https://nihongomocktest.com").replace(/\/$/, "");
      return Response.redirect(mainSite + "/", 302);
    }
    return proxyToSite(request, url, upstream);
  },
};

/* ---------------------------------------------------------------
   1. Share links
   --------------------------------------------------------------- */
async function shareLink(request, env, url, testId, publicBase) {
  // from=share lets the exam page show past results to a student who
  // already finished this test (instead of silently starting a new one).
  const target = `${publicBase}/exam.html?testId=${encodeURIComponent(testId)}&from=share`;

  // Real browsers announce themselves with Sec-Fetch-Dest: document
  // (previewer bots don't send it) → plain 302. Everyone else gets the
  // preview page and is never redirected.
  const ua = request.headers.get("User-Agent") || "";
  const looksLikeBot = /bot|crawl|spider|preview|google|facebookexternalhit|whatsapp|telegram|slack|twitter|linkedin|discord|embed|fetch|curl|wget/i.test(ua);
  const isRealBrowser = request.headers.get("Sec-Fetch-Dest") === "document" && !looksLikeBot;
  if (isRealBrowser) {
    return Response.redirect(target, 302);
  }

  let title = "";
  let category = "";
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/get_test_share_info`, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_test_id: testId }),
      cf: { cacheTtl: 300, cacheEverything: true },
    });
    if (res.ok) {
      const rows = await res.json();
      if (rows[0]) {
        title = rows[0].title || "";
        category = rows[0].category_name || "";
      }
    }
  } catch (_) {
    // Lookup failed → generic title below; people are still sent on.
  }

  const pageTitle = title ? `${title} | Nihongo Mock Test` : "Nihongo Mock Test";
  const description = title
    ? `${category ? category + " · " : ""}Sign in to take this mock test.`
    : "Sign in to take your mock test.";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${esc(pageTitle)}</title>
<meta name="description" content="${esc(description)}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Nihongo Mock Test" />
<meta property="og:title" content="${esc(pageTitle)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:url" content="${esc(url.href)}" />
<meta name="twitter:card" content="summary" />
<meta name="twitter:title" content="${esc(pageTitle)}" />
<meta name="twitter:description" content="${esc(description)}" />
</head>
<body style="font-family:sans-serif;text-align:center;padding:48px 16px">
<h1 style="font-size:1.3rem">${esc(title || "Nihongo Mock Test")}</h1>
<p><a href="${esc(target)}" style="font-size:1.1rem">Open this mock test</a></p>
</body>
</html>`;

  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=UTF-8", "Cache-Control": "public, max-age=300", Vary: "Sec-Fetch-Dest, User-Agent" },
  });
}

/* ---------------------------------------------------------------
   2. The whole site on this domain
   --------------------------------------------------------------- */
async function proxyToSite(request, url, upstream) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }

  const headers = new Headers();
  FORWARD_HEADERS.forEach((h) => {
    const v = request.headers.get(h);
    if (v) headers.set(h, v);
  });

  let res;
  try {
    res = await fetch(`${upstream}${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      redirect: "manual",
    });
  } catch (_) {
    return new Response("The site is temporarily unavailable. Please try again in a moment.", {
      status: 502,
      headers: { "Content-Type": "text/plain; charset=UTF-8", "Cache-Control": "no-store" },
    });
  }

  const out = new Response(res.body, res);
  // Keep the visitor on this domain if GitHub Pages redirects.
  const location = out.headers.get("Location");
  if (location) {
    const abs = new URL(location, `${upstream}${url.pathname}`).href;
    if (abs.startsWith(upstream)) out.headers.set("Location", url.origin + abs.slice(upstream.length));
  }
  out.headers.delete("x-github-request-id");
  return out;
}

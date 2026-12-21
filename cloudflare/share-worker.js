/**
 * share-worker.js — Cloudflare Worker that makes a shared mock-test link
 * show the TEST'S NAME in WhatsApp / Messenger / Telegram / Google previews.
 *
 * Why this exists: the real link (exam.html?testId=...) sits behind login,
 * and previewer bots can neither log in nor run JS, so they only ever saw
 * the generic "Sign In | NMT CBT" page. This Worker answers the bot with a
 * tiny HTML page whose <meta> tags carry the test name. A real person who
 * opens the same link (a normal browser) gets a 302 straight on to the real
 * exam page; bots are deliberately NOT redirected, so
 * the normal login / access checks are completely unchanged.
 *
 * Share link format:  https://<worker-domain>/?t=<testId>
 *
 * Worker variables (Settings → Variables, NOT hardcoded here):
 *   SUPABASE_URL       https://pdirimwbisdeustcxazy.supabase.co
 *   SUPABASE_ANON_KEY  the public anon key (same one in js/config.js)
 *   SITE_URL           where the real site lives, no trailing slash, e.g.
 *                      https://nmt-567.github.io/jft-mock-tests
 *                      (switch to https://nihongomocktest.com later)
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const testId = (url.searchParams.get("t") || "").trim();
    const site = (env.SITE_URL || "").replace(/\/$/, "");

    // Not a valid test link → just send the visitor to the site's home.
    if (!UUID_RE.test(testId)) {
      return Response.redirect(site || "/", 302);
    }

    const target = `${site}/exam.html?testId=${encodeURIComponent(testId)}`;

    // WHO is asking? Link previewers (Google Classroom, WhatsApp, Telegram,
    // Facebook, Slack...) FOLLOW redirects and then report the title of
    // wherever they land — which is the login page. So they must NEVER be
    // redirected. Real browsers announce themselves with a Sec-Fetch-Dest
    // "document" header (previewer bots don't send it), so those are sent
    // straight on with a plain 302; everything else gets the preview page.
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
      // Lookup failed → fall through to the generic title below. The
      // visitor is still redirected to the real page either way.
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
  },
};

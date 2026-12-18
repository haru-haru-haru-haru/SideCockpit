/**
 * SideCockpit Cloud Proxy (Cloudflare Workers)
 *  1) POST /              - Discord OAuth Token Exchange Proxy (keeps DISCORD_CLIENT_SECRET off client)
 *  2) GET  /apex/map      - Cached Apex Legends Status map rotation proxy (60s edge cache)
 *  3) GET  /apex/stats    - Cached Apex Legends Status player rank/stats proxy (120s edge cache)
 *
 * Required secrets/vars in Cloudflare Worker:
 *   - DISCORD_CLIENT_ID (Plaintext var)
 *   - DISCORD_CLIENT_SECRET (Encrypted secret)
 *   - APEX_API_KEY (Encrypted secret, free key from https://portal.apexlegendsapi.com/)
 */
export default {
  async fetch(request, env, ctx) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);

    // ==================== APEX LEGENDS STATUS CACHED PROXY ====================
    if (request.method === "GET" && (url.pathname === "/apex/map" || url.pathname === "/apex/stats")) {
      if (!env.APEX_API_KEY) {
        return Response.json({ error: "apex_not_configured" }, { status: 503, headers: corsHeaders });
      }

      const cache = caches.default;
      const cacheKey = new Request(url.toString(), { method: "GET" });
      const cached = await cache.match(cacheKey);
      if (cached) {
        const hitHeaders = new Headers(cached.headers);
        Object.entries(corsHeaders).forEach(([k, v]) => hitHeaders.set(k, v));
        hitHeaders.set("X-SideCockpit-Cache", "HIT");
        return new Response(cached.body, { status: cached.status, headers: hitHeaders });
      }

      let upstreamUrl;
      let ttlSeconds = 60;
      if (url.pathname === "/apex/map") {
        upstreamUrl = `https://api.mozambiquehe.re/maprotation?version=2&auth=${encodeURIComponent(env.APEX_API_KEY)}`;
        ttlSeconds = 60;
      } else {
        const uid = (url.searchParams.get("uid") || "").trim();
        const player = (url.searchParams.get("player") || "").trim();
        const platform = (url.searchParams.get("platform") || "PC").trim().toUpperCase();
        if (!["PC", "PS4", "X1", "SWITCH"].includes(platform)) {
          return Response.json({ error: "invalid_platform" }, { status: 400, headers: corsHeaders });
        }
        if (uid) {
          if (!/^\d{5,24}$/.test(uid)) {
            return Response.json({ error: "invalid_uid" }, { status: 400, headers: corsHeaders });
          }
          upstreamUrl = `https://api.mozambiquehe.re/bridge?auth=${encodeURIComponent(env.APEX_API_KEY)}&uid=${encodeURIComponent(uid)}&platform=${encodeURIComponent(platform)}`;
        } else {
          if (!player || player.length > 64) {
            return Response.json({ error: "missing_player" }, { status: 400, headers: corsHeaders });
          }
          upstreamUrl = `https://api.mozambiquehe.re/bridge?auth=${encodeURIComponent(env.APEX_API_KEY)}&player=${encodeURIComponent(player)}&platform=${encodeURIComponent(platform)}`;
        }
        ttlSeconds = 120;
      }

      const upstreamRes = await fetch(upstreamUrl, {
        headers: { "User-Agent": "SideCockpit-Proxy/1.0" }
      });
      const bodyText = await upstreamRes.text();
      const response = new Response(bodyText, {
        status: upstreamRes.status,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": upstreamRes.ok ? `public, max-age=${ttlSeconds}` : "no-store",
          "X-SideCockpit-Cache": "MISS"
        }
      });

      if (upstreamRes.ok && ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
      }
      return response;
    }

    // ==================== DISCORD OAUTH TOKEN EXCHANGE ====================
    if (request.method !== "POST") {
      return Response.json({ error: "method_not_allowed" }, { status: 405, headers: corsHeaders });
    }

    if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET) {
      return Response.json({ error: "server_not_configured" }, { status: 500, headers: corsHeaders });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "invalid_json" }, { status: 400, headers: corsHeaders });
    }

    const grantType = body?.grant_type;
    const form = new URLSearchParams();
    form.set("client_id", env.DISCORD_CLIENT_ID);
    form.set("client_secret", env.DISCORD_CLIENT_SECRET);

    if (grantType === "authorization_code") {
      if (!body.code || !body.redirect_uri) {
        return Response.json({ error: "missing_code_or_redirect_uri" }, { status: 400, headers: corsHeaders });
      }
      // Restrict redirect_uri to local SideCockpit callback only
      if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(body.redirect_uri)) {
        return Response.json({ error: "invalid_redirect_uri" }, { status: 400, headers: corsHeaders });
      }
      form.set("grant_type", "authorization_code");
      form.set("code", String(body.code));
      form.set("redirect_uri", String(body.redirect_uri));
    } else if (grantType === "refresh_token") {
      if (!body.refresh_token) {
        return Response.json({ error: "missing_refresh_token" }, { status: 400, headers: corsHeaders });
      }
      form.set("grant_type", "refresh_token");
      form.set("refresh_token", String(body.refresh_token));
    } else {
      return Response.json({ error: "unsupported_grant_type" }, { status: 400, headers: corsHeaders });
    }

    const discordRes = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString()
    });

    const text = await discordRes.text();
    return new Response(text, {
      status: discordRes.status,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json; charset=utf-8"
      }
    });
  }
};

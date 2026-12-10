/**
 * SideCockpit Discord OAuth Token Exchange Proxy (Cloudflare Workers)
 * Keeps DISCORD_CLIENT_SECRET safely on Cloudflare instead of shipping it inside SideCockpit.exe.
 *
 * Required secrets/vars in Cloudflare Worker:
 *   - DISCORD_CLIENT_ID (Plaintext var)
 *   - DISCORD_CLIENT_SECRET (Encrypted secret)
 */
export default {
  async fetch(request, env) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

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

// src/app/api/auth/google/callback/route.ts
import { NextRequest } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

// Ensure this route runs on the Node.js runtime (not Edge) so Buffer and service role work reliably
export const runtime = "nodejs";

function decodeJwtPayload<T = unknown>(jwt?: string): T | null {
  if (!jwt) return null;
  const parts = jwt.split(".");
  if (parts.length < 2) return null;
  const payloadB64 = parts[1]
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  try {
    const padded = payloadB64 + "===".slice((payloadB64.length + 3) % 4);
    const json = Buffer.from(padded, "base64").toString("utf8");
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const error = req.nextUrl.searchParams.get("error");

  if (error) {
    return new Response(`Google OAuth error: ${error}`, { status: 400 });
  }

  if (!code) {
    return new Response("Missing code", { status: 400 });
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return new Response("Missing GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET", { status: 500 });
  }

  // Build site URL from request origin to exactly match the host the user is on
  const requestOrigin = req.nextUrl.origin;
  const siteUrl = requestOrigin || process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");
  const redirectUri = `${siteUrl}/api/auth/google/callback`;

  // Exchange code for tokens
  const params = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    return new Response(`Failed to exchange code. ${errText}`, { status: 502 });
  }

  const tokenJson = await tokenRes.json();
  const { id_token, access_token, expires_in, token_type } = tokenJson as {
    id_token?: string;
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    token_type: string;
  };

  // Derive user profile either from Google userinfo API or by decoding id_token
  let googleUser: { sub: string; name?: string; email?: string | null } | null = null;
  try {
    const userinfoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    if (userinfoRes.ok) {
      const info = await userinfoRes.json();
      googleUser = { sub: info.sub, name: info.name, email: info.email ?? null };
    } else {
      console.warn("Failed to fetch Google userinfo", await userinfoRes.text());
    }
  } catch (e) {
    console.warn("Exception fetching Google userinfo", e);
  }
  // If userinfo was unavailable or incomplete, decode id_token (JWT) to get basic claims
  if (!googleUser || !googleUser.name || googleUser.email == null) {
    const claims = decodeJwtPayload<{ sub: string; email?: string; name?: string; given_name?: string; family_name?: string }>(id_token);
    if (claims && claims.sub) {
      const fullName = claims.name || [claims.given_name, claims.family_name].filter(Boolean).join(" ");
      // Debug: print decoded claims (safe subset) after decode
      console.log("[OAuth Callback] Decoded id_token claims:", {
        sub: claims.sub,
        email: claims.email ?? null,
        name: fullName || claims.name || null,
      });
      googleUser = {
        sub: claims.sub,
        name: fullName || googleUser?.name || "Google User",
        email: claims.email ?? googleUser?.email ?? null,
      };
      // Debug: print resolved googleUser profile that will be persisted
      console.log("[OAuth Callback] Resolved googleUser:", googleUser);
    }
  }

  // Persist minimal user info to Supabase (best-effort; do not block login on failure)
  // BUT: Skip persistence if this is an email change flow - the change-email endpoint will handle it
  const isEmailChangeFlow = req.nextUrl.searchParams.get("state") === "email_change";
  
  if (!isEmailChangeFlow) {
    try {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
      const supabaseKey =
        process.env.SUPABASE_SECRET_KEY ||
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
        process.env.SUPABASE_PUBLISHABLE_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
        process.env.SUPABASE_ANON_KEY;

      if (!supabaseUrl || !supabaseKey) {
        console.warn("[OAuth Callback] Missing Supabase env vars; skipping persistence.");
      } else if (!googleUser) {
        console.warn("[OAuth Callback] Missing googleUser profile; skipping persistence.");
      } else {
        if (!process.env.SUPABASE_SECRET_KEY && !process.env.SUPABASE_SERVICE_ROLE_KEY) {
          console.warn("[OAuth Callback] Using publishable/anon key for writes — ensure RLS allows insert into public.users or set SUPABASE_SECRET_KEY on server.");
        }

        const supabase = createSupabaseClient(supabaseUrl, supabaseKey, {
          auth: { persistSession: false },
        });

        const email = googleUser.email ?? null;
        if (!email) {
          return new Response("Missing email from Google OAuth profile", { status: 400 });
        }

        // Check if user already exists in the database
        const { data: existingUser, error: findErr } = await supabase
          .from("users")
          .select("id, email, auth_provider, password, created_at")
          .eq("email", email)
          .maybeSingle();

        // 1. Strict Provider Separation: If registered with Email & Password, reject Google login
        if (
          existingUser &&
          (existingUser.auth_provider === "credentials" ||
            (existingUser.password && existingUser.auth_provider !== "google"))
        ) {
          const errorMsg = encodeURIComponent(
            "This email was registered with Email & Password. Please sign in using your password instead of Google."
          );
          return Response.redirect(`${siteUrl}/?auth_error=${errorMsg}`, 302);
        }

        const baseName = (googleUser.name || (email ? email.split("@")[0] : "Google User")).trim();
        const username = baseName.substring(0, 100) || "Google User";

        const payload: {
          username: string;
          email: string;
          auth_provider: string;
          is_verified: boolean;
          created_at: string;
        } = {
          username,
          email,
          auth_provider: "google",
          is_verified: true,
          created_at: existingUser?.created_at || new Date().toISOString(),
        };

        const { data, error } = await supabase
          .from("users")
          .upsert(payload, { onConflict: "email" })
          .select();

        if (error) {
          console.error("[OAuth Callback] Supabase upsert error:", error.message);
        } else {
          console.log("[OAuth Callback] Supabase upsert success", { rows: data?.length || 0, user: data?.[0] });
        }
      }
    } catch (e) {
      console.error("[OAuth Callback] Exception during Supabase persistence:", e);
    }
  }

  // Return a tiny HTML page that stores the session in browser localStorage and then redirects
  const sessionObj = {
    token_type,
    access_token,
    id_token,
    exp: Math.floor(Date.now() / 1000) + (expires_in ?? 3600),
  };

  const sessionB64 = Buffer.from(JSON.stringify(sessionObj)).toString("base64");
  const newEmailB64 = Buffer.from(googleUser?.email || "").toString("base64");
  const stateParam = req.nextUrl.searchParams.get("state") || "login";
  
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Signing you in…</title></head>
<body>
<script>
(function(){
  try {
    var isEmailChange = '${stateParam}' === 'email_change';
    
    // For email change: store session in sessionStorage temporarily (not localStorage) until verification
    // For normal login: save to localStorage immediately
    if (isEmailChange) {
      // Don't save to localStorage yet - wait for verification
      var newEmail = atob('${newEmailB64}');
      if (newEmail) {
        sessionStorage.setItem('newEmail', newEmail);
      }
      // Store session temporarily in sessionStorage for the change-email page
      var sessionJson = atob('${sessionB64}');
      sessionStorage.setItem('tempSession', sessionJson);
      window.location.replace('${siteUrl}/profile/change-email');
    } else {
      // Normal login - save session immediately
      var json = atob('${sessionB64}');
      localStorage.setItem('session', json);
      window.location.replace('${siteUrl}/interest');
    }
  } catch (e) {
    console.error('Failed to process authentication', e);
    window.location.replace('${siteUrl}/');
  }
})();
</script>
<p>Signing you in…</p>
</body></html>`;

  return new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

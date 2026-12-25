// src/app/api/auth/google/callback/route.ts
import { NextRequest, NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import {
  createJwtToken,
  decodeJwtPayload,
  timingSafeStringEqual,
  SESSION_COOKIE_NAME,
  DEFAULT_SESSION_MAX_AGE,
} from "@/lib/auth";

export const runtime = "nodejs";

const OAUTH_STATE_COOKIE = "google_oauth_state";

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const error = req.nextUrl.searchParams.get("error");
  const stateParam = req.nextUrl.searchParams.get("state");
  const stateCookie = req.cookies.get(OAUTH_STATE_COOKIE)?.value;

  if (error) {
    return new Response("Google OAuth error", { status: 400 });
  }

  if (!code) {
    return new Response("Missing code", { status: 400 });
  }

  // CSRF protection: verify OAuth state matches the HttpOnly cookie nonce
  if (!stateParam || !stateCookie || !timingSafeStringEqual(stateParam, stateCookie)) {
    return new Response("Invalid or expired OAuth state. Please try signing in again.", {
      status: 403,
    });
  }

  // Strict allowlist for flow
  const isEmailChangeFlow = stateParam.startsWith("email_change:");
  if (!isEmailChangeFlow && !stateParam.startsWith("login:")) {
    return new Response("Invalid OAuth state flow", { status: 403 });
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return new Response("Missing GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET", { status: 500 });
  }

  const requestOrigin = req.nextUrl.origin;
  const siteUrl =
    requestOrigin ||
    process.env.NEXT_PUBLIC_SITE_URL ||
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
    return new Response("Failed to exchange authorization code with Google.", { status: 502 });
  }

  const tokenJson = await tokenRes.json();
  const { id_token, access_token } = tokenJson as {
    id_token?: string;
    access_token: string;
  };

  // Derive user profile from Google userinfo API (or id_token received directly from Google over HTTPS)
  let googleUser: { sub: string; name?: string; email?: string | null } | null = null;
  try {
    const userinfoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    if (userinfoRes.ok) {
      const info = await userinfoRes.json();
      googleUser = { sub: info.sub, name: info.name, email: info.email ?? null };
    } else {
      console.warn("Failed to fetch Google userinfo");
    }
  } catch (e) {
    console.warn("Exception fetching Google userinfo", e);
  }

  if (!googleUser || !googleUser.name || googleUser.email == null) {
    const claims = decodeJwtPayload<{
      sub: string;
      email?: string;
      name?: string;
      given_name?: string;
      family_name?: string;
    }>(id_token);
    if (claims && claims.sub) {
      const fullName =
        claims.name || [claims.given_name, claims.family_name].filter(Boolean).join(" ");
      googleUser = {
        sub: claims.sub,
        name: fullName || googleUser?.name || "Google User",
        email: claims.email ?? googleUser?.email ?? null,
      };
    }
  }

  const email = googleUser?.email?.trim().toLowerCase() ?? null;
  if (!email || !googleUser) {
    return new Response("Missing email from Google OAuth profile", { status: 400 });
  }

  let dbUserId: string | number = googleUser.sub;
  let dbUsername = (googleUser.name || email.split("@")[0] || "Google User")
    .trim()
    .substring(0, 100);
  let dbRole = "user";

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
      } else {
        if (!process.env.SUPABASE_SECRET_KEY && !process.env.SUPABASE_SERVICE_ROLE_KEY) {
          console.warn(
            "[OAuth Callback] Using publishable/anon key for writes — ensure RLS allows insert into public.users or set SUPABASE_SECRET_KEY on server."
          );
        }

        const supabase = createSupabaseClient(supabaseUrl, supabaseKey, {
          auth: { persistSession: false },
        });

        const { data: existingUser } = await supabase
          .from("users")
          .select("id, email, username, role, auth_provider, password, created_at")
          .eq("email", email)
          .maybeSingle();

        // Strict Provider Separation: If registered with Email & Password, reject Google login
        if (
          existingUser &&
          (existingUser.auth_provider === "credentials" ||
            (existingUser.password && existingUser.auth_provider !== "google"))
        ) {
          const errorMsg = encodeURIComponent(
            "This email was registered with Email & Password. Please sign in using your password instead of Google."
          );
          const redirectResp = NextResponse.redirect(`${siteUrl}/?auth_error=${errorMsg}`, 302);
          redirectResp.cookies.delete({ name: OAUTH_STATE_COOKIE, path: "/api/auth/google" });
          return redirectResp;
        }

        const payload = {
          username: existingUser?.username || dbUsername,
          email,
          auth_provider: "google",
          is_verified: true,
          created_at: existingUser?.created_at || new Date().toISOString(),
        };

        const { data, error: upsertErr } = await supabase
          .from("users")
          .upsert(payload, { onConflict: "email" })
          .select("id, username, role");

        if (upsertErr) {
          console.error("[OAuth Callback] Supabase upsert error:", upsertErr.message);
        } else if (data?.[0]) {
          dbUserId = data[0].id ?? dbUserId;
          dbUsername = data[0].username || dbUsername;
          dbRole = data[0].role || dbRole;
        }
      }
    } catch (e) {
      console.error("[OAuth Callback] Exception during Supabase persistence:", e);
    }
  }

  // Issue our own cryptographically signed HS256 JWT
  const now = Math.floor(Date.now() / 1000);
  const signedToken = createJwtToken({
    sub: String(dbUserId),
    email,
    name: dbUsername,
    role: dbRole,
    iat: now,
    exp: now + DEFAULT_SESSION_MAX_AGE,
  });

  const sessionObj = {
    token_type: "Bearer",
    access_token: signedToken,
    id_token: signedToken,
    exp: now + DEFAULT_SESSION_MAX_AGE,
  };

  // Safe JSON serialization with strict boolean flag — zero raw query/state interpolation
  const redirectTarget = isEmailChangeFlow ? "/profile/change-email" : "/interest";
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Signing you in…</title></head>
<body>
<script>
(function(){
  try {
    var isEmailChange = ${isEmailChangeFlow ? "true" : "false"};
    var sessionData = ${safeJsonForScript(sessionObj)};
    var verifiedEmail = ${safeJsonForScript(email)};
    if (isEmailChange) {
      if (verifiedEmail) {
        sessionStorage.setItem('newEmail', verifiedEmail);
      }
      sessionStorage.setItem('tempSession', JSON.stringify(sessionData));
      window.location.replace(${safeJsonForScript(redirectTarget)});
    } else {
      localStorage.setItem('session', JSON.stringify(sessionData));
      window.location.replace(${safeJsonForScript(redirectTarget)});
    }
  } catch (e) {
    console.error('Failed to process authentication', e);
    window.location.replace('/');
  }
})();
</script>
<p>Signing you in…</p>
</body></html>`;

  const response = new NextResponse(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });

  // Clear one-time CSRF state cookie
  response.cookies.delete({ name: OAUTH_STATE_COOKIE, path: "/api/auth/google" });

  // For normal login, also set the HttpOnly session cookie
  if (!isEmailChangeFlow) {
    response.cookies.set(SESSION_COOKIE_NAME, signedToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: DEFAULT_SESSION_MAX_AGE,
    });
  }

  return response;
}

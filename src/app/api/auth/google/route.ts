// src/app/api/auth/google/route.ts
import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

const OAUTH_STATE_COOKIE = "google_oauth_state";

export async function GET(req: NextRequest) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const emailChange = req.nextUrl.searchParams.get("emailChange");

  if (!clientId) {
    return new Response("Missing GOOGLE_CLIENT_ID", { status: 500 });
  }

  // Derive base URL from the incoming request to avoid redirect_uri mismatches
  const requestOrigin = req.nextUrl.origin;
  const siteUrl =
    requestOrigin ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");

  const redirectUri = `${siteUrl}/api/auth/google/callback`;

  // Strict allowlist for flow + cryptographically random CSRF nonce
  const flow = emailChange === "true" ? "email_change" : "login";
  const nonce = crypto.randomBytes(32).toString("hex");
  const state = `${flow}:${nonce}`;

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    access_type: "offline",
    prompt: "consent",
    state,
  });

  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  const response = NextResponse.redirect(authUrl, 302);

  response.cookies.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/auth/google",
    maxAge: 600, // 10 minutes
  });

  return response;
}

// src/lib/middleware.ts
// Central authentication & authorization middleware for API routes.
// Wrap any route handler with `withAuth(handler)` to enforce verified HS256 JWT validation
// via either the `Authorization: Bearer <token>` header or the HttpOnly `tamdan_session` cookie.

import { NextRequest } from "next/server";
import { SupabaseClient } from "@supabase/supabase-js";
import { SESSION_COOKIE_NAME, verifyJwtToken } from "@/lib/auth";

export type JwtClaims = {
  sub: string;
  email?: string;
  name?: string;
  phone_number?: string;
  role?: string;
  iat?: number;
  exp?: number;
};

/**
 * Extracts a JWT token from the Authorization Bearer header or HttpOnly session cookie.
 */
export function extractTokenFromRequest(req: NextRequest): string | null {
  const authHeader =
    req.headers.get("Authorization") || req.headers.get("authorization");

  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim();
    if (token) return token;
  }

  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (cookieToken) {
    return cookieToken;
  }

  return null;
}

/**
 * Verifies the request's JWT cryptographically (HS256 signature + exp/iat).
 */
export function verifyRequestAuth(req: NextRequest): JwtClaims | null {
  const token = extractTokenFromRequest(req);
  if (!token) return null;

  const claims = verifyJwtToken<{
    sub?: string;
    email?: string;
    name?: string;
    phone_number?: string;
    role?: string;
    iat?: number;
    exp?: number;
  }>(token);

  if (!claims?.sub) return null;

  return {
    sub: String(claims.sub),
    email: typeof claims.email === "string" ? claims.email : undefined,
    name: typeof claims.name === "string" ? claims.name : undefined,
    phone_number: typeof claims.phone_number === "string" ? claims.phone_number : undefined,
    role: typeof claims.role === "string" ? claims.role : undefined,
    iat: claims.iat,
    exp: claims.exp,
  };
}

/**
 * Checks whether an email belongs to an active admin in `public.admin` (single source of truth).
 */
export async function isActiveAdmin(
  supabase: SupabaseClient,
  email?: string | null
): Promise<boolean> {
  if (!email || typeof email !== "string") return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;

  const { data, error } = await supabase
    .from("admin")
    .select("id, is_active")
    .ilike("email", normalized)
    .maybeSingle();

  if (error || !data) return false;
  return data.is_active !== false;
}

/**
 * Higher-order function that wraps a Next.js API route handler with verified JWT auth.
 */
export function withAuth(
  handler: (req: NextRequest, claims: JwtClaims) => Promise<Response>
): (req: NextRequest) => Promise<Response> {
  return async (req: NextRequest): Promise<Response> => {
    const claims = verifyRequestAuth(req);

    if (!claims) {
      return Response.json(
        { ok: false, error: "Invalid, missing, or expired authentication token" },
        { status: 401 }
      );
    }

    return handler(req, claims);
  };
}

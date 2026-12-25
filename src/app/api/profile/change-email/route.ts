// src/app/api/profile/change-email/route.ts
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { withAuth, JwtClaims } from "@/lib/middleware";
import {
  isValidEmailFormat,
  createJwtToken,
  buildSessionCookieHeader,
  DEFAULT_SESSION_MAX_AGE,
} from "@/lib/auth";

export const runtime = "nodejs";

const SAFE_USER_FIELDS =
  "id, username, email, secondary_email, phone_number, chat_id, topic_limit, is_verified, created_at";

async function handlePost(req: NextRequest, claims: JwtClaims): Promise<Response> {
  try {
    const currentEmail = claims.email?.trim().toLowerCase();
    if (!currentEmail) {
      return Response.json(
        { ok: false, error: "Email not present in token" },
        { status: 400 }
      );
    }

    const body = await req.json().catch(() => null);
    const newEmail =
      typeof body?.new_email === "string" ? body.new_email.trim().toLowerCase() : "";

    if (!newEmail || !isValidEmailFormat(newEmail)) {
      return Response.json(
        { ok: false, error: "Please provide a valid new_email address." },
        { status: 400 }
      );
    }

    // Scope strictly to the authenticated user's email from verified JWT claims
    if (newEmail === currentEmail) {
      return Response.json(
        {
          ok: false,
          error:
            "New email is the same as your current email. Please choose a different email address.",
        },
        { status: 400 }
      );
    }

    const supabaseUrl =
      process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
    const supabaseKey =
      process.env.SUPABASE_SECRET_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseKey) {
      return Response.json({ ok: false, error: "Supabase env missing" }, { status: 500 });
    }

    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
    });

    // Fetch the authenticated user strictly by claims.email
    const { data: currentUser, error: fetchError } = await supabase
      .from("users")
      .select("id, email, username, role")
      .eq("email", currentEmail)
      .maybeSingle();

    if (fetchError) {
      return Response.json({ ok: false, error: fetchError.message }, { status: 502 });
    }

    if (!currentUser) {
      return Response.json({ ok: false, error: "User not found" }, { status: 404 });
    }

    // Check if new email already exists in the system
    const { data: existingUser, error: checkError } = await supabase
      .from("users")
      .select("id")
      .eq("email", newEmail)
      .maybeSingle();

    if (checkError) {
      return Response.json({ ok: false, error: checkError.message }, { status: 502 });
    }

    if (existingUser) {
      return Response.json(
        {
          ok: false,
          error: "This email already exists in the system. Please use a different email.",
          code: "EMAIL_EXISTS",
        },
        { status: 409 }
      );
    }

    // Update ONLY the authenticated user's record
    const { data: updatedUser, error: updateError } = await supabase
      .from("users")
      .update({ email: newEmail })
      .eq("id", currentUser.id)
      .select(SAFE_USER_FIELDS)
      .maybeSingle();

    if (updateError) {
      return Response.json({ ok: false, error: updateError.message }, { status: 502 });
    }

    if (!updatedUser) {
      return Response.json({ ok: false, error: "Failed to update email" }, { status: 500 });
    }

    // Issue a refreshed signed JWT reflecting the updated email
    const now = Math.floor(Date.now() / 1000);
    const refreshedToken = createJwtToken({
      sub: String(updatedUser.id),
      email: newEmail,
      name: updatedUser.username || claims.name || newEmail.split("@")[0],
      role: currentUser.role || claims.role || "user",
      iat: now,
      exp: now + DEFAULT_SESSION_MAX_AGE,
    });

    const sessionObj = {
      token_type: "Bearer",
      access_token: refreshedToken,
      id_token: refreshedToken,
      expires_in: DEFAULT_SESSION_MAX_AGE,
    };

    return Response.json(
      { ok: true, user: updatedUser, session: sessionObj },
      {
        headers: {
          "Set-Cookie": buildSessionCookieHeader(refreshedToken),
        },
      }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown";
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
}

export const POST = withAuth(handlePost);

// src/app/api/profile/route.ts
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { withAuth, JwtClaims } from "@/lib/middleware";

export const runtime = "nodejs";

const SAFE_USER_FIELDS =
  "id, username, email, secondary_email, phone_number, chat_id, topic_limit, is_verified, created_at";

function getSupabase() {
  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) return null;
  return createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } });
}

async function handleGet(_req: NextRequest, claims: JwtClaims): Promise<Response> {
  try {
    if (!claims.email) {
      return Response.json({ ok: false, error: "Email not present in token" }, { status: 400 });
    }

    const supabase = getSupabase();
    if (!supabase) {
      return Response.json({ ok: false, error: "Supabase env missing" }, { status: 500 });
    }

    const { data: user, error: userErr } = await supabase
      .from("users")
      .select(SAFE_USER_FIELDS)
      .eq("email", claims.email)
      .maybeSingle();

    if (userErr) {
      return Response.json({ ok: false, error: userErr.message }, { status: 502 });
    }

    if (!user) {
      return Response.json({ ok: false, error: "User not found" }, { status: 404 });
    }

    return Response.json({ ok: true, user });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown";
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
}

async function handlePatch(req: NextRequest, claims: JwtClaims): Promise<Response> {
  try {
    if (!claims.email) {
      return Response.json({ ok: false, error: "Email not present in token" }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return Response.json({ ok: false, error: "Invalid request body" }, { status: 400 });
    }

    // Reject direct chat_id manipulation — Telegram linking must go through verified token flow
    if ("chat_id" in body) {
      return Response.json(
        {
          ok: false,
          error:
            "Direct chat_id updates are not permitted. Use the verified Telegram connection flow to link, or pass unlink_telegram: true to unlink.",
        },
        { status: 400 }
      );
    }

    const username =
      typeof body.username === "string" ? body.username.trim() : undefined;
    const secondaryEmail =
      typeof body.secondary_email === "string"
        ? body.secondary_email.trim().toLowerCase()
        : undefined;
    const phoneNumber =
      typeof body.phone_number === "string" ? body.phone_number.trim() : undefined;
    const unlinkTelegram = body.unlink_telegram === true;

    if (
      username === undefined &&
      secondaryEmail === undefined &&
      phoneNumber === undefined &&
      !unlinkTelegram
    ) {
      return Response.json({ ok: false, error: "Missing fields to update" }, { status: 400 });
    }

    const supabase = getSupabase();
    if (!supabase) {
      return Response.json({ ok: false, error: "Supabase env missing" }, { status: 500 });
    }

    // If updating phone_number, ensure it's not already registered to another user
    if (phoneNumber !== undefined && phoneNumber !== "") {
      const { data: existingPhone, error: pe } = await supabase
        .from("users")
        .select("email, phone_number")
        .eq("phone_number", phoneNumber)
        .limit(1);

      if (pe) {
        return Response.json({ ok: false, error: pe.message }, { status: 502 });
      }

      if (existingPhone && existingPhone.length > 0) {
        if (existingPhone[0].email !== claims.email) {
          return Response.json(
            { ok: false, error: "This phone number is already linked to another account." },
            { status: 409 }
          );
        }
      }
    }

    // If updating secondary_email, ensure it's not already used by another user
    if (secondaryEmail !== undefined) {
      const { data: existingEmail, error: e1 } = await supabase
        .from("users")
        .select("email, secondary_email")
        .eq("email", secondaryEmail)
        .limit(1);

      if (e1) {
        return Response.json({ ok: false, error: e1.message }, { status: 502 });
      }

      if (existingEmail && existingEmail.length > 0) {
        if (existingEmail[0].email !== claims.email) {
          return Response.json({ ok: false, error: "Email already in use" }, { status: 409 });
        }
      }

      const { data: existingSecondary, error: e2 } = await supabase
        .from("users")
        .select("email, secondary_email")
        .eq("secondary_email", secondaryEmail)
        .limit(1);

      if (e2) {
        return Response.json({ ok: false, error: e2.message }, { status: 502 });
      }

      if (existingSecondary && existingSecondary.length > 0) {
        if (existingSecondary[0].email !== claims.email) {
          return Response.json({ ok: false, error: "Email already in use" }, { status: 409 });
        }
      }
    }

    const updates: Record<string, unknown> = {};
    if (username !== undefined) updates.username = username;
    if (secondaryEmail !== undefined) updates.secondary_email = secondaryEmail;
    if (phoneNumber !== undefined) updates.phone_number = phoneNumber || null;
    if (unlinkTelegram) updates.chat_id = null;

    const { data, error } = await supabase
      .from("users")
      .update(updates)
      .eq("email", claims.email)
      .select(SAFE_USER_FIELDS)
      .maybeSingle();

    if (error) {
      return Response.json({ ok: false, error: error.message }, { status: 502 });
    }

    return Response.json({ ok: true, user: data });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown";
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
}

export const GET = withAuth(handleGet);
export const PATCH = withAuth(handlePatch);

// src/app/api/auth/magic-login/route.ts
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  isValidEmailFormat,
  createJwtToken,
  buildSessionCookieHeader,
} from "@/lib/auth";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const authHeader =
      req.headers.get("Authorization") || req.headers.get("authorization");
    const supabaseAccessToken = authHeader?.startsWith("Bearer ")
      ? authHeader.slice("Bearer ".length).trim()
      : "";

    if (!supabaseAccessToken) {
      return Response.json(
        { ok: false, error: "Missing verified authentication token." },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => ({}));

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
    const supabaseKey =
      process.env.SUPABASE_SECRET_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseKey) {
      return Response.json(
        { ok: false, error: "Database configuration missing" },
        { status: 500 }
      );
    }

    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
    });

    // Cryptographically verify the Supabase Auth access token server-side
    const {
      data: { user: authUser },
      error: authErr,
    } = await supabase.auth.getUser(supabaseAccessToken);

    if (authErr || !authUser?.email || !isValidEmailFormat(authUser.email)) {
      return Response.json(
        { ok: false, error: "Invalid or expired magic link session." },
        { status: 401 }
      );
    }

    const email = authUser.email.trim().toLowerCase();

    // 1. Fetch user by verified email from users table
    const { data: existingUser, error: userErr } = await supabase
      .from("users")
      .select("id, username, email, phone_number, chat_id, is_verified")
      .eq("email", email)
      .maybeSingle();

    if (userErr) {
      console.error("[MagicLogin] Fetch user error:", userErr.message);
      return Response.json(
        { ok: false, error: `Database error: ${userErr.message}` },
        { status: 500 }
      );
    }

    let user = existingUser;

    // 2. If user doesn't exist in users table yet, create them automatically
    if (!user) {
      const metaUsername =
        typeof authUser.user_metadata?.username === "string"
          ? authUser.user_metadata.username.trim()
          : "";
      const bodyUsername =
        typeof body?.username === "string" ? body.username.trim() : "";
      const derivedUsername =
        metaUsername || bodyUsername || email.split("@")[0];

      const { data: newUser, error: insertErr } = await supabase
        .from("users")
        .insert({
          email,
          username: derivedUsername,
          is_verified: Boolean(authUser.email_confirmed_at),
          created_at: new Date().toISOString(),
        })
        .select("id, username, email, phone_number, chat_id, is_verified")
        .maybeSingle();

      if (insertErr) {
        console.error("[MagicLogin] Insert user error:", insertErr.message);
        return Response.json(
          { ok: false, error: `Failed to create user: ${insertErr.message}` },
          { status: 500 }
        );
      }
      user = newUser;
    } else if (authUser.email_confirmed_at && !user.is_verified) {
      // Mark existing user as verified only when Supabase confirms email verification
      await supabase
        .from("users")
        .update({ is_verified: true })
        .eq("email", email);
    }

    const username = user?.username || email.split("@")[0];
    const userId = user?.id || authUser.id;
    const now = Math.floor(Date.now() / 1000);
    const token = createJwtToken({
      sub: userId,
      email,
      name: username,
      phone_number: user?.phone_number || "",
      iat: now,
      exp: now + 30 * 24 * 60 * 60,
    });

    const sessionObj = {
      token_type: "Bearer",
      access_token: token,
      id_token: token,
      expires_in: 2592000,
    };

    return Response.json(
      {
        ok: true,
        session: sessionObj,
        user: {
          id: userId,
          username,
          email,
          phone_number: user?.phone_number || null,
          chat_id: user?.chat_id || null,
        },
      },
      {
        headers: {
          "Set-Cookie": buildSessionCookieHeader(token),
        },
      }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Magic login failed.";
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
}

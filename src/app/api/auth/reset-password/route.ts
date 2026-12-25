// src/app/api/auth/reset-password/route.ts
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  isValidEmailFormat,
  hashPassword,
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
        {
          ok: false,
          error: "A verified password recovery session is required.",
        },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => null);
    const password = typeof body?.password === "string" ? body.password : "";

    if (!password || password.length < 8) {
      return Response.json(
        { ok: false, error: "Password must be at least 8 characters long." },
        { status: 400 }
      );
    }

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

    // Verify the Supabase Auth recovery access token server-side
    const {
      data: { user: authUser },
      error: authErr,
    } = await supabase.auth.getUser(supabaseAccessToken);

    if (authErr || !authUser?.email || !isValidEmailFormat(authUser.email)) {
      return Response.json(
        {
          ok: false,
          error: "Invalid or expired recovery session. Please request a new reset link.",
        },
        { status: 401 }
      );
    }

    const email = authUser.email.trim().toLowerCase();
    const hashedPassword = hashPassword(password);

    // 1. Update password in the custom users table for the verified user ONLY
    const { data: updatedUser, error: updateErr } = await supabase
      .from("users")
      .update({ password: hashedPassword })
      .eq("email", email)
      .select("id, username, email, phone_number, chat_id")
      .maybeSingle();

    if (updateErr) {
      console.error("[ResetPassword] Update users table error:", updateErr.message);
      return Response.json(
        { ok: false, error: `Failed to update password: ${updateErr.message}` },
        { status: 500 }
      );
    }

    // 2. Sync password to Supabase Auth for this verified user ID if secret/service role key is configured
    if (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY) {
      try {
        await supabase.auth.admin.updateUserById(authUser.id, { password });
      } catch (syncErr) {
        console.warn("[ResetPassword] Supabase auth sync warning:", syncErr);
      }
    }

    // 3. Issue a signed Tamdan session JWT and HttpOnly cookie
    const username = updatedUser?.username || email.split("@")[0];
    const userId = updatedUser?.id || authUser.id;
    const now = Math.floor(Date.now() / 1000);
    const token = createJwtToken({
      sub: userId,
      email,
      name: username,
      phone_number: updatedUser?.phone_number || "",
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
        message: "Password has been successfully updated.",
        session: sessionObj,
        user: {
          id: userId,
          username,
          email,
          phone_number: updatedUser?.phone_number || null,
          chat_id: updatedUser?.chat_id || null,
        },
      },
      {
        headers: {
          "Set-Cookie": buildSessionCookieHeader(token),
        },
      }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to reset password.";
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
}

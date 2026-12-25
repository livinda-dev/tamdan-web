// src/app/api/bots/generate-telegram-token/route.ts
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { withAuth, JwtClaims } from "@/lib/middleware";
import crypto from "crypto";

export const runtime = "nodejs";

async function handlePost(_req: NextRequest, claims: JwtClaims): Promise<Response> {
  try {
    if (!claims.email) {
      return Response.json(
        { ok: false, error: "Email not present in token" },
        { status: 401 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
    const supabaseKey =
      process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseKey) {
      return Response.json(
        { ok: false, error: "Server database configuration missing" },
        { status: 500 }
      );
    }

    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
    });

    // Always retrieve phone_number strictly from the authenticated user's DB record
    // Never trust client-supplied phone_number (prevents IDOR)
    const { data: user, error: userErr } = await supabase
      .from("users")
      .select("phone_number")
      .eq("email", claims.email)
      .maybeSingle();

    if (userErr) {
      console.error("Failed to fetch user phone_number:", userErr.message);
      return Response.json({ error: "Failed to verify user profile" }, { status: 500 });
    }

    const phone_number = user?.phone_number?.trim();
    if (!phone_number) {
      return Response.json(
        { error: "Please add a phone number in your profile before connecting Telegram." },
        { status: 400 }
      );
    }

    // Generate a unique one-time token (valid for 15 minutes)
    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    // Store the token in the telegram_tokens table
    const { error: insertError } = await supabase.from("telegram_tokens").insert({
      token,
      phone_number,
      expires_at: expiresAt.toISOString(),
      used: false,
    });

    if (insertError) {
      console.error("Failed to store token:", insertError);
      return Response.json({ error: "Failed to generate token" }, { status: 500 });
    }

    return Response.json({ ok: true, token });
  } catch (err) {
    console.error("Token generation error:", err);
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
}

export const POST = withAuth(handlePost);

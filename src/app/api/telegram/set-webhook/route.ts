// src/app/api/telegram/set-webhook/route.ts
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { TELEGRAM_API_URL } from "@/lib/telegram";
import { timingSafeStringEqual } from "@/lib/auth";
import { verifyRequestAuth, isActiveAdmin } from "@/lib/middleware";

export const runtime = "nodejs";

function getSupabase() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !serviceKey) return null;
  return createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
}

async function isAuthorizedRequest(req: NextRequest): Promise<boolean> {
  const internalSecret = process.env.TELEGRAM_INTERNAL_SECRET;
  const headerSecret =
    req.headers.get("x-telegram-api-secret") ||
    (req.headers.get("authorization")?.startsWith("Bearer ")
      ? req.headers.get("authorization")!.slice("Bearer ".length).trim()
      : "");

  if (internalSecret && headerSecret && timingSafeStringEqual(headerSecret, internalSecret)) {
    return true;
  }

  const claims = verifyRequestAuth(req);
  if (claims?.email) {
    const supabase = getSupabase();
    if (supabase) {
      return isActiveAdmin(supabase, claims.email);
    }
  }

  return false;
}

export async function GET(req: NextRequest) {
  try {
    const authorized = await isAuthorizedRequest(req);
    if (!authorized) {
      return Response.json(
        { success: false, error: "Unauthorized: admin or server secret required" },
        { status: 401 }
      );
    }

    if (!TELEGRAM_API_URL) {
      return Response.json(
        { success: false, error: "TELEGRAM_BOT_TOKEN is not configured" },
        { status: 500 }
      );
    }

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "");
    if (!siteUrl) {
      return Response.json(
        { success: false, error: "NEXT_PUBLIC_SITE_URL must be configured" },
        { status: 500 }
      );
    }

    const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (!webhookSecret) {
      return Response.json(
        { success: false, error: "TELEGRAM_WEBHOOK_SECRET must be configured" },
        { status: 500 }
      );
    }

    const webhookUrl = `${siteUrl}/api/telegram/webhook`;

    const res = await fetch(`${TELEGRAM_API_URL}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: webhookSecret,
      }),
    });
    const json = await res.json();

    return Response.json({
      success: json.ok === true,
      registered_webhook: webhookUrl,
      telegram_response: json,
    });
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return Response.json({ success: false, error: errorMsg }, { status: 500 });
  }
}

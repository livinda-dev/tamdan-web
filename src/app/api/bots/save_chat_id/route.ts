// src/app/api/bots/save_chat_id/route.ts
import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * Disabled: Direct chat_id updates bypass Telegram token verification.
 * Telegram accounts must be linked via /api/bots/generate-telegram-token and /api/telegram/webhook.
 */
export async function POST() {
  return NextResponse.json(
    {
      ok: false,
      error:
        "This endpoint has been disabled. Please link your Telegram account using the verified one-time token flow.",
    },
    { status: 410 }
  );
}

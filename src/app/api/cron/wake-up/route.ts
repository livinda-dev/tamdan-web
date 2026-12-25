import { NextResponse } from "next/server";
import { timingSafeStringEqual } from "@/lib/auth";

export const runtime = "nodejs";
export const maxDuration = 60; // Max allowed execution time (seconds)
export const dynamic = "force-dynamic";

const TARGET_URLS = [
  "https://news-pro-5cab.onrender.com/",
  "https://n8n-service-rtt5.onrender.com",
];

export async function GET(request: Request) {
  // Fail closed: require CRON_SECRET to be configured and matched in constant time
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization") || "";
  if (!cronSecret || !timingSafeStringEqual(authHeader, `Bearer ${cronSecret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const results = await Promise.allSettled(
    TARGET_URLS.map(async (url) => {
      const startTime = Date.now();
      try {
        const response = await fetch(url, {
          method: "GET",
          headers: {
            "User-Agent": "RenderWakeUpCron/1.0",
          },
          // 60-second timeout to allow Render free tier containers time to spin up
          signal: AbortSignal.timeout(60000),
        });

        return {
          url,
          status: response.status,
          ok: response.ok,
          durationMs: Date.now() - startTime,
        };
      } catch (err: unknown) {
        return {
          url,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          durationMs: Date.now() - startTime,
        };
      }
    })
  );

  return NextResponse.json({
    message: "Wake-up ping executed",
    timestamp: new Date().toISOString(),
    results: results.map((r, i) =>
      r.status === "fulfilled"
        ? r.value
        : {
            url: TARGET_URLS[i],
            ok: false,
            error: (r as PromiseRejectedResult).reason,
          }
    ),
  });
}

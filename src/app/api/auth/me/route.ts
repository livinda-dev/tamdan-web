// src/app/api/auth/me/route.ts
import { NextRequest } from "next/server";
import { verifyRequestAuth } from "@/lib/middleware";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const claims = verifyRequestAuth(req);
  if (!claims) {
    return Response.json(
      { ok: false, error: "Invalid, missing, or expired session" },
      { status: 401 }
    );
  }

  return Response.json({
    ok: true,
    exp: claims.exp ?? null,
    user: {
      id: claims.sub,
      username: claims.name || "User",
      email: claims.email ?? null,
    },
  });
}

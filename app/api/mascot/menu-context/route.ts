import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, getClientIp, resolveRouteRateLimit } from "@/lib/mascot/guards";
import { getLiveMenuContext } from "@/lib/mascot/menuContext";
import { warmMascotRuntime } from "@/lib/mascot/warmup";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const ip = getClientIp(request.headers);
  const rateLimit = checkRateLimit(ip, {
    bucket: "mascot-menu-context",
    windowMs: 60_000,
    maxRequests: resolveRouteRateLimit("mascot-menu-context", 60),
  });

  if (!rateLimit.allowed) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(rateLimit.retryAfterMs / 1000)
    );
    return NextResponse.json(
      {
        errorCode: "GEMINI_RATE_LIMITED",
        message: "Too many menu requests. Please try again shortly.",
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(retryAfterSeconds),
        },
      }
    );
  }

  try {
    const startedAt = performance.now();
    const menuContext = await getLiveMenuContext();
    const menuDur = Math.max(0, Math.round((performance.now() - startedAt) * 10) / 10);
    // Non-blocking background pre-warm of singletons & current IST Shalini 16kHz greetings
    void warmMascotRuntime();

    return NextResponse.json(menuContext, {
      status: 200,
      headers: {
        "Cache-Control": "public, s-maxage=60, stale-while-revalidate=30",
        "X-Menu-Cache-At": menuContext.cachedAt,
        "X-Menu-Cache": menuContext.cacheHit ? "HIT" : "MISS",
        "X-Menu-Estimated-Tokens": String(menuContext.estimatedTokens),
        "Server-Timing": `menu;dur=${menuDur.toFixed(1)}, total;dur=${menuDur.toFixed(1)}`,
      },
    });
  } catch (error) {
    console.error("[Mascot MenuContext] Failed to load live menu:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json(
      {
        errorCode: "NETWORK_ERROR",
        message: "Unable to load live menu context right now.",
      },
      { status: 500 }
    );
  }
}

import { NextResponse } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import { getKlineKeeperStatus, triggerKlineKeeperSync } from "@/lib/server/localHistoryService";

export async function GET(request: Request) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  return NextResponse.json({ keeper: getKlineKeeperStatus() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const result = triggerKlineKeeperSync();
  return NextResponse.json(result, { status: result.started ? 202 : 200 });
}

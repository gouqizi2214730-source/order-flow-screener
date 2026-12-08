import type { NextRequest } from "next/server";
import { isAllowedOrigin, loadConfig } from "@/lib/server/configStore";
import { APP_VERSION } from "@/lib/site";

export async function GET(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return Response.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const cfg = loadConfig();
  return Response.json(
    {
      finnhubApiKey: cfg.dataSources.finnhubApiKey.trim(),
      desktopMode: process.env.ORDERFLOW_DESKTOP === "1",
      appVersion: `v${APP_VERSION}`,
    },
    { headers: { "cache-control": "no-store" } }
  );
}

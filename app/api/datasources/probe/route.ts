import type { NextRequest } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import { probeAllDataSources } from "@/lib/server/dataSourceService";

export async function POST(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return Response.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const report = await probeAllDataSources();
  return Response.json(report, { headers: { "cache-control": "no-store" } });
}

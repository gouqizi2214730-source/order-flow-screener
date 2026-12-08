import type { NextRequest } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import { getDataSourcesStatus, updateDataSourcesConfig } from "@/lib/server/dataSourceService";

export async function GET(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return Response.json({ error: "Forbidden origin" }, { status: 403 });
  }
  return Response.json(getDataSourcesStatus(), { headers: { "cache-control": "no-store" } });
}

export async function POST(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return Response.json({ error: "Forbidden origin" }, { status: 403 });
  }
  try {
    const body = (await request.json()) as {
      finnhubApiKey?: string;
      clearFinnhubApiKey?: boolean;
      proxyUrl?: string;
      siteUrl?: string;
    };
    const status = updateDataSourcesConfig(body);
    return Response.json(status, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Invalid payload" },
      { status: 400 }
    );
  }
}

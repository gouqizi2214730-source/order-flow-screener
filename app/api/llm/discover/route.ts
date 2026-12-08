import type { NextRequest } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import { discoverProviderModels } from "@/lib/server/llmService";

export async function POST(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return Response.json({ error: "Forbidden origin" }, { status: 403 });
  }
  try {
    const body = (await request.json().catch(() => ({}))) as { providerId?: string };
    const result = await discoverProviderModels(body.providerId);
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return Response.json(
      { ok: false, message: err instanceof Error ? err.message : "Discovery failed" },
      { status: 500 }
    );
  }
}

import type { NextRequest } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import { listProviders } from "@/lib/server/llmService";

export async function GET(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return Response.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const { providers } = listProviders();
  const data: Array<{ id: string; object: string; created: number; owned_by: string }> = [
    {
      id: "order-flow-microstructure-agent",
      object: "model",
      created: 1732180000,
      owned_by: "order-flow-screener",
    },
  ];
  for (const p of providers) {
    for (const m of p.models) {
      data.push({
        id: `${p.id}/${m}`,
        object: "model",
        created: 1732180000,
        owned_by: p.id,
      });
    }
  }
  return Response.json({ object: "list", data }, { headers: { "cache-control": "no-store" } });
}

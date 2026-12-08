import type { NextRequest } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import { listProviders, updateProviderConfig, type UpdateProviderInput } from "@/lib/server/llmService";

export async function GET(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return Response.json({ error: "Forbidden origin" }, { status: 403 });
  }
  return Response.json(listProviders(), { headers: { "cache-control": "no-store" } });
}

export async function POST(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return Response.json({ error: "Forbidden origin" }, { status: 403 });
  }
  try {
    const body = (await request.json()) as Partial<UpdateProviderInput>;
    if (!body.providerId || typeof body.providerId !== "string") {
      return Response.json({ error: "providerId is required" }, { status: 400 });
    }
    const updated = updateProviderConfig({
      providerId: body.providerId,
      baseUrl: body.baseUrl,
      apiKey: body.apiKey,
      clearApiKey: body.clearApiKey,
      defaultModel: body.defaultModel,
      temperature: body.temperature,
      setActive: body.setActive,
    });
    return Response.json(updated, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Invalid payload" },
      { status: 400 }
    );
  }
}

import type { NextRequest } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import { runOpenAICompatCompletion } from "@/lib/server/llmService";
import type { MicrostructureSnapshot } from "@/lib/engine/snapshotBuilder";

export async function POST(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return Response.json({ error: "Forbidden origin" }, { status: 403 });
  }
  try {
    const body = (await request.json()) as {
      model?: string;
      messages?: Array<{ role: string; content: string }>;
      temperature?: number;
      snapshot?: MicrostructureSnapshot | null;
    };
    const payload = await runOpenAICompatCompletion(body);
    return Response.json(payload, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Completion error" },
      { status: 400 }
    );
  }
}

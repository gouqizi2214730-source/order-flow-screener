import type { NextRequest } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import { createAnalysisStream } from "@/lib/server/llmService";
import type { MicrostructureSnapshot } from "@/lib/engine/snapshotBuilder";

export async function POST(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return Response.json({ error: "Forbidden origin" }, { status: 403 });
  }
  try {
    const body = (await request.json()) as {
      snapshot?: MicrostructureSnapshot | null;
      question?: string;
      providerId?: string;
      model?: string;
    };
    const stream = await createAnalysisStream({
      snapshot: body.snapshot ?? null,
      question: body.question,
      providerId: body.providerId,
      model: body.model,
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Analysis failed" },
      { status: 400 }
    );
  }
}

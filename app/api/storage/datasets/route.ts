import { NextResponse } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import {
  deleteLocalFiles,
  getKlineKeeperStatus,
  listDownloadJobs,
  scanLocalDatasets,
} from "@/lib/server/localHistoryService";

export async function GET(request: Request) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }

  try {
    const inventory = scanLocalDatasets();
    return NextResponse.json(
      {
        ...inventory,
        jobs: listDownloadJobs(),
        keeper: getKlineKeeperStatus(),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }

  try {
    const body = (await request.json()) as {
      kind?: "klines" | "ticks";
      feedId?: string;
      symbol?: string;
      fileNames?: string[];
    };

    if ((body.kind !== "klines" && body.kind !== "ticks") || !body.feedId || !body.symbol) {
      return NextResponse.json({ error: "Missing kind, feedId, or symbol" }, { status: 400 });
    }

    const res = deleteLocalFiles({
      kind: body.kind,
      feedId: body.feedId,
      symbol: body.symbol,
      fileNames: Array.isArray(body.fileNames) ? body.fileNames : undefined,
    });

    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.startsWith("Invalid") || msg.includes("traversal") ? 400 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

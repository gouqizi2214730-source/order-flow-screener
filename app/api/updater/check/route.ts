import type { NextRequest } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import { checkForUpdates } from "@/lib/server/updaterService";

export async function GET(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return Response.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const result = await checkForUpdates();
  return Response.json(result, { headers: { "cache-control": "no-store" } });
}

import { APP_VERSION, FORK_REPO, UPSTREAM_REPO } from "@/lib/site";
import { listProviders } from "@/lib/server/llmService";

export async function GET() {
  const llm = listProviders();
  return Response.json(
    {
      status: "ok",
      app: "OrderFlowScreener",
      version: `v${APP_VERSION}`,
      runtime: process.env.ORDERFLOW_DESKTOP === "1" ? "desktop" : "web",
      fork: FORK_REPO,
      upstream: UPSTREAM_REPO,
      activeLlm: `${llm.activeProviderId}/${llm.activeModel}`,
      timestamp: new Date().toISOString(),
    },
    { headers: { "cache-control": "no-store" } }
  );
}

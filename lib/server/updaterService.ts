// ============================================================
// SERVER-SIDE AUTO-UPDATER & UPSTREAM SYNC CHECKER
// Compares local version against Fork Releases & Upstream Releases
// with strict HTTPS download host allowlisting.
// ============================================================

import { APP_VERSION, FORK_REPO, UPSTREAM_REPO } from "@/lib/site";

export const INSTALLER_ASSET_NAME = "OrderFlowScreener-Setup-win64.exe";

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

export function parseSemver(tag: string): [number, number, number] {
  const clean = tag.trim().replace(/^[vV]/, "").split("-")[0];
  const parts = clean.split(".").map((segment) => {
    const n = Number.parseInt(segment, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function validateInstallerUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return null;
    if (!ALLOWED_DOWNLOAD_HOSTS.has(u.hostname.toLowerCase())) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export interface UpdateCheckResult {
  currentVersion: string;
  forkRepo: string;
  upstreamRepo: string;
  latestForkTag: string;
  latestUpstreamTag: string;
  hasUpdate: boolean;
  downloadUrl: string;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt: string;
  desktopCapable: boolean;
  statusMessage: string;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  assets?: Array<{ name?: string; browser_download_url?: string }>;
}

async function fetchLatestRelease(repo: string): Promise<GitHubReleaseResponse | null> {
  try {
    const resp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `OrderFlowScreener-CN/${APP_VERSION}`,
      },
      signal: AbortSignal.timeout(5_000),
      cache: "no-store",
    });
    if (!resp.ok) return null;
    return (await resp.json()) as GitHubReleaseResponse;
  } catch {
    return null;
  }
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  const currentVersion = `v${APP_VERSION}`;
  const [forkRes, upstreamRes] = await Promise.allSettled([
    fetchLatestRelease(FORK_REPO),
    fetchLatestRelease(UPSTREAM_REPO),
  ]);

  const forkData = forkRes.status === "fulfilled" ? forkRes.value : null;
  const upstreamData = upstreamRes.status === "fulfilled" ? upstreamRes.value : null;

  const latestForkTag = forkData?.tag_name || currentVersion;
  const latestUpstreamTag = upstreamData?.tag_name || currentVersion;
  let downloadUrl = "";
  for (const asset of forkData?.assets ?? []) {
    const name = asset.name ?? "";
    if (name === INSTALLER_ASSET_NAME || name.endsWith("-Setup-win64.exe")) {
      downloadUrl = validateInstallerUrl(asset.browser_download_url ?? "") ?? "";
      if (downloadUrl) break;
    }
  }

  const hasUpdate = compareSemver(latestForkTag, currentVersion) > 0;
  const desktopCapable = process.env.ORDERFLOW_DESKTOP === "1" && process.platform === "win32";
  const statusMessage = hasUpdate
    ? `发现新版本 ${latestForkTag}（当前 ${currentVersion}），可一键下载安装包并静默覆盖升级。`
    : `当前已是最新版本 (${currentVersion}) ｜ 上游基准版本: ${latestUpstreamTag}`;

  return {
    currentVersion,
    forkRepo: FORK_REPO,
    upstreamRepo: UPSTREAM_REPO,
    latestForkTag,
    latestUpstreamTag,
    hasUpdate,
    downloadUrl,
    releaseUrl: forkData?.html_url || `https://github.com/${FORK_REPO}/releases`,
    releaseNotes: forkData?.body || "",
    publishedAt: forkData?.published_at || "",
    desktopCapable,
    statusMessage,
  };
}

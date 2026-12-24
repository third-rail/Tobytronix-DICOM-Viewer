import { isElectron } from './platform';

/** The shape vite.config.ts's versionJsonPlugin writes to dist/version.json. */
export interface VersionInfo {
  commit: string;
  prNumber: string | null;
  date: string;
  label: string;
}

/**
 * Whether checking for a newer build makes sense here at all. Electron loads its bundle from
 * disk via file://, so there's never a newer one to fetch. A local dev/preview server has nothing
 * deploying to it, so "newer than this build" has no sensible meaning there either -- only the
 * published site does.
 */
export function isUpdateCheckSupported(): boolean {
  if (isElectron()) return false;
  if (typeof location === 'undefined') return false;
  const { protocol, hostname } = location;
  if (protocol !== 'http:' && protocol !== 'https:') return false;
  return hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '::1';
}

function isVersionInfo(value: unknown): value is VersionInfo {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.commit === 'string' && typeof v.label === 'string';
}

/**
 * Fetches the version info for whatever build is currently live, bypassing both the browser's
 * HTTP cache and GitHub Pages' edge cache (which can otherwise keep serving a stale response for
 * several minutes after a deploy) -- a fresh query string makes this a cache-distinct URL on
 * every call. Returns null on any failure (offline, 404, malformed JSON) rather than throwing, so
 * callers can treat "can't tell" the same as "no update" and stay silent.
 */
export async function fetchLatestVersion(): Promise<VersionInfo | null> {
  try {
    const url = new URL('version.json', location.href);
    url.searchParams.set('_', Date.now().toString());
    const response = await fetch(url.toString(), { cache: 'no-store' });
    if (!response.ok) return null;
    const data: unknown = await response.json();
    return isVersionInfo(data) ? data : null;
  } catch {
    return null;
  }
}

/**
 * True when `latest` is a genuinely different, known build from the one currently running --
 * never true from a missing or 'unknown' commit on either side, so a build that couldn't
 * determine its own git commit (e.g. no .git available) never falsely claims an update.
 */
export function isNewerBuild(latest: VersionInfo | null, currentCommit: string): boolean {
  if (!latest) return false;
  if (latest.commit === 'unknown' || currentCommit === 'unknown') return false;
  return latest.commit !== currentCommit;
}

/**
 * Reloads the page onto whatever build is live now. Plain location.reload() can be satisfied by
 * a cached copy of the exact same URL; navigating to a URL with a fresh query string forces a
 * real network request past both the browser cache and GitHub Pages' edge cache.
 */
export function reloadToLatest(): void {
  const url = new URL(location.href);
  url.searchParams.set('v', Date.now().toString());
  location.href = url.toString();
}

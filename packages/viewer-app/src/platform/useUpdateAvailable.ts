import { useEffect, useState } from 'react';
import { fetchLatestVersion, isNewerBuild, isUpdateCheckSupported, type VersionInfo } from './updateCheck';

const POLL_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Polls for a newer deployed build while this tab is open, returning its info once found (or
 * null while none is known). Checks on mount, every five minutes after that, and whenever the
 * tab regains focus or visibility -- covering the case where Toby switches back after a deploy
 * finished rather than waiting out the full interval. Never un-finds an update once one is
 * found: a later failed check (e.g. a transient offline blip) shouldn't make an already-shown
 * button disappear.
 */
export function useUpdateAvailable(): VersionInfo | null {
  const [latest, setLatest] = useState<VersionInfo | null>(null);

  useEffect(() => {
    if (!isUpdateCheckSupported()) return;

    let cancelled = false;
    const check = async () => {
      const result = await fetchLatestVersion();
      if (!cancelled && isNewerBuild(result, __APP_VERSION_COMMIT__)) {
        setLatest(result);
      }
    };

    void check();
    const intervalId = setInterval(check, POLL_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, []);

  return latest;
}

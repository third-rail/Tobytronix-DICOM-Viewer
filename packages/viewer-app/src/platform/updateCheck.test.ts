import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchLatestVersion, isNewerBuild, isUpdateCheckSupported, reloadToLatest } from './updateCheck';

vi.mock('./platform', () => ({ isElectron: vi.fn(() => false) }));
import { isElectron } from './platform';

function setLocation(url: string) {
  const parsed = new URL(url);
  vi.stubGlobal('location', parsed);
}

describe('isUpdateCheckSupported', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(isElectron).mockReturnValue(false);
  });

  it('is true on the published site', () => {
    setLocation('https://third-rail.github.io/Tobytronix-DICOM-Viewer/');
    expect(isUpdateCheckSupported()).toBe(true);
  });

  it('is false in Electron, whatever the location', () => {
    setLocation('https://third-rail.github.io/Tobytronix-DICOM-Viewer/');
    vi.mocked(isElectron).mockReturnValue(true);
    expect(isUpdateCheckSupported()).toBe(false);
  });

  it('is false on localhost, where nothing deploys', () => {
    setLocation('http://localhost:4173/');
    expect(isUpdateCheckSupported()).toBe(false);
  });

  it('is false on 127.0.0.1', () => {
    setLocation('http://127.0.0.1:4173/');
    expect(isUpdateCheckSupported()).toBe(false);
  });

  it('is false for a file:// load', () => {
    setLocation('file:///tmp/dist/index.html');
    expect(isUpdateCheckSupported()).toBe(false);
  });
});

describe('isNewerBuild', () => {
  it('is false when there is no fetched info', () => {
    expect(isNewerBuild(null, 'abc1234')).toBe(false);
  });

  it('is false when the commit matches', () => {
    expect(isNewerBuild({ commit: 'abc1234', prNumber: null, date: '2026-12-24', label: 'abc1234' }, 'abc1234')).toBe(
      false,
    );
  });

  it('is true when the commit differs', () => {
    expect(isNewerBuild({ commit: 'def5678', prNumber: '79', date: '2026-12-24', label: 'x' }, 'abc1234')).toBe(true);
  });

  it('never fires off an unknown commit on either side', () => {
    expect(isNewerBuild({ commit: 'unknown', prNumber: null, date: 'x', label: 'x' }, 'abc1234')).toBe(false);
    expect(isNewerBuild({ commit: 'abc1234', prNumber: null, date: 'x', label: 'x' }, 'unknown')).toBe(false);
  });
});

describe('fetchLatestVersion', () => {
  beforeEach(() => {
    setLocation('https://third-rail.github.io/Tobytronix-DICOM-Viewer/');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('fetches version.json with a cache-busting query and no-store', async () => {
    const info = { commit: 'def5678', prNumber: '79', date: '2026-12-24', label: 'PR #79 · def5678 · 2026-12-24' };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => info });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchLatestVersion();

    expect(result).toEqual(info);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('version.json');
    expect(String(url)).toMatch(/[?&]_=\d+/);
    expect(init).toEqual({ cache: 'no-store' });
  });

  it('returns null on a non-OK response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));
    expect(await fetchLatestVersion()).toBeNull();
  });

  it('returns null on a network failure instead of throwing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(fetchLatestVersion()).resolves.toBeNull();
  });

  it('returns null for malformed JSON missing the expected fields', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ notAVersion: true }) }));
    expect(await fetchLatestVersion()).toBeNull();
  });
});

describe('reloadToLatest', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('navigates to the current URL with a fresh cache-busting query param', () => {
    const assignedUrls: string[] = [];
    const currentHref = 'https://third-rail.github.io/Tobytronix-DICOM-Viewer/?popout=a';
    vi.stubGlobal('location', {
      get href() {
        return currentHref;
      },
      set href(value: string) {
        assignedUrls.push(value);
      },
    });

    reloadToLatest();

    expect(assignedUrls).toHaveLength(1);
    const url = new URL(assignedUrls[0]);
    expect(url.searchParams.get('popout')).toBe('a');
    expect(url.searchParams.get('v')).toMatch(/^\d+$/);
  });
});

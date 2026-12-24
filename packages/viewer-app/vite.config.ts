import { execSync } from 'node:child_process'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// Runs once, at build/dev-server start, not in the browser -- so this always reflects the
// commit actually being built, for both the live site and a local build, letting Toby tell a
// stale build apart from a current one just by looking at the running app.
function run(command: string): string | null {
  try {
    return execSync(command, { encoding: 'utf-8' }).trim()
  } catch {
    return null
  }
}

interface VersionInfo {
  commit: string
  prNumber: string | null
  date: string
  label: string
}

function computeVersionInfo(): VersionInfo {
  const commit = run('git rev-parse --short HEAD') ?? 'unknown'
  const date = run('git log -1 --format=%cd --date=short') ?? new Date().toISOString().slice(0, 10)
  // This repo merges pull requests with GitHub's default (non-squash) merge commit, whose subject
  // is always exactly "Merge pull request #N from ...". The most recent one reachable from the
  // commit being built is that commit's own latest merged PR. The pattern is single-quoted so the
  // shell `run()` passes it through doesn't treat `#` as a comment marker.
  const mergeSubject = run("git log -1 --grep='^Merge pull request #' --format=%s")
  const prNumber = mergeSubject?.match(/^Merge pull request #(\d+)/)?.[1] ?? null
  const label = prNumber ? `PR #${prNumber} · ${commit} · ${date}` : `${commit} · ${date}`
  return { commit, prNumber, date, label }
}

// Publishes the same version info baked into this build as dist/version.json, so a page already
// open in a browser can fetch it (cache-busted, see updateCheck.ts) and notice a newer build went
// live -- without this, Toby's only signal that a deploy landed is the version label changing
// after a reload, which GitHub Pages' ~10-minute edge cache makes unreliable.
function versionJsonPlugin(info: VersionInfo): Plugin {
  return {
    name: 'emit-version-json',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(info) })
    },
  }
}

// Cornerstone3D's DICOM codec workers (openjpeg/openjph/charls) need SharedArrayBuffer, which
// only exists in a cross-origin-isolated page — hence the COOP/COEP headers on both dev and preview.
const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

const versionInfo = computeVersionInfo()

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), versionJsonPlugin(versionInfo)],
  // @cornerstonejs/polymorphic-segmentation's worker (registerPolySegWorker.js) pulls in
  // @icr/polyseg-wasm, whose Emscripten-generated loader expects to be handed a URL string for its
  // .wasm file (via `locateFile`), not an auto-instantiated module -- see the patch in
  // patches/@icr+polyseg-wasm+0.4.0.patch, which changes its bare `.wasm` import to `.wasm?url` so
  // Vite's asset pipeline resolves it to a URL instead of trying (and, inside a bundled worker
  // chunk, failing) to auto-instantiate it.
  worker: { format: 'es' },
  // Relative asset paths so the built app also works loaded directly via file:// in Electron.
  base: './',
  server: { headers: crossOriginIsolationHeaders },
  preview: { headers: crossOriginIsolationHeaders },
  define: {
    __APP_VERSION_LABEL__: JSON.stringify(versionInfo.label),
    __APP_VERSION_COMMIT__: JSON.stringify(versionInfo.commit),
  },
})

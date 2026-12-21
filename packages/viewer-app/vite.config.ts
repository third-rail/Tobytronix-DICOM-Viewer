import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Cornerstone3D's DICOM codec workers (openjpeg/openjph/charls) need SharedArrayBuffer, which
// only exists in a cross-origin-isolated page — hence the COOP/COEP headers on both dev and preview.
const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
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
})

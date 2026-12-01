import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import process from 'node:process';
import { readFileSync } from 'node:fs';

// Release version shown in the app footer. Bumped by scripts/bump-version.mjs
// together with the server and the vX.Y.Z git tag that triggers a deploy.
const { version: appVersion } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

const normalizeBasePath = (basePath = '/') => {
  const trimmedBasePath = basePath.trim();
  if (!trimmedBasePath || trimmedBasePath === '/') return '/';

  const withLeadingSlash = trimmedBasePath.startsWith('/') ? trimmedBasePath : `/${trimmedBasePath}`;
  return withLeadingSlash.endsWith('/') ? withLeadingSlash : `${withLeadingSlash}/`;
};

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');

  // esbuild (used by Vite for minification) is Go-based and honours GOMAXPROCS.
  // Production minification of the vendor chunks can spike memory past the
  // Windows commit limit on machines with a small page file, crashing the build
  // with "out of memory". Capping esbuild's parallelism keeps peak memory low
  // and the build reliable. Overridable — set GOMAXPROCS in the environment to
  // use more cores on a machine with plenty of memory.
  if (command === 'build' && !process.env.GOMAXPROCS) {
    process.env.GOMAXPROCS = '2';
  }

  return {
    base: normalizeBasePath(env.VITE_BASE_PATH),
    plugins: [react()],
    define: {
      __APP_VERSION__: JSON.stringify(appVersion)
    },
    server: {
      // Official dev port is 5173. strictPort keeps Vite on 5173 (it will fail
      // fast rather than silently switching ports) so the front-end origin
      // always matches the back-end CORS allow-list. `npm run dev` opens the
      // corporate landing page directly.
      port: Number(env.VITE_DEV_PORT) || 5173,
      strictPort: env.VITE_STRICT_PORT !== 'false',
      host: env.VITE_DEV_HOST || true,
      open: '/iis-transaction-monitoring-system/'
    },
    build: {
      // Split the heaviest / most independent libraries into their own chunks so
      // a single route never pulls the entire vendor graph on first paint.
      // ExcelJS (~22MB) is additionally lazy-imported in source (see
      // utils/iisTransactions.js) so it is only fetched when an admin actually
      // uploads or exports a workbook.
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          // Only isolate the two heaviest, independent libraries. ExcelJS ships
          // an already-minified bundle and is lazy-loaded; React is shared by
          // every route. We deliberately do NOT force all of antd into one
          // chunk — letting the bundler split it per-route keeps each chunk small
          // enough for esbuild to minify without spiking memory, and improves
          // route-level load performance.
          //
          // Written as a function rather than the object form: Vite 8 bundles
          // with Rolldown, which accepts only the function signature and fails
          // the build outright on the object map ("manualChunks is not a
          // function") after transforming every module.
          manualChunks(id) {
            if (id.includes('node_modules/exceljs')) return 'exceljs';
            if (/node_modules[\\/](react|react-dom|react-router|react-router-dom)[\\/]/.test(id)) return 'react-vendor';
            return undefined;
          }
        }
      }
    }
  };
});

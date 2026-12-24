import { defineConfig } from "vite";

const apiPort = process.env.PORT ?? "3000";

export default defineConfig({
  root: "src/web",
  build: { outDir: "../../dist/web", emptyOutDir: true },
  server: {
    host: "127.0.0.1",
    // The API accepts this port only (see src/server/config.ts).
    port: 5173,
    strictPort: true,
    // The API compares Host with Origin, so pass the browser's Host header on unchanged.
    proxy: { "/api": { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false } },
  },
});

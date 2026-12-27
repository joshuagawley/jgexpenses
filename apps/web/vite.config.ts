import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";
import { startupPreloadPlugin } from "#/pwa/vitePreloadPlugin.ts";
import { pwaServiceWorkerPlugin } from "#/pwa/vitePwaPlugin.ts";

export default defineConfig({
  plugins: [tailwindcss(), startupPreloadPlugin(), pwaServiceWorkerPlugin()],
  test: { setupFiles: ["vitest.region.ts", "vitest.setup.ts"] },
  server: {
    port: 5173,
    proxy: {
      "/v1": "http://localhost:8080",
      "/healthz": "http://localhost:8080",
    },
  },
});

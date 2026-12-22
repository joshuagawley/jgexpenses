import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";
import { pwaServiceWorkerPlugin } from "#/pwa/vitePwaPlugin.ts";

export default defineConfig({
  plugins: [tailwindcss(), pwaServiceWorkerPlugin()],
  test: { setupFiles: ["vitest.setup.ts"] },
  server: {
    port: 5173,
    proxy: {
      "/v1": "http://localhost:8080",
      "/healthz": "http://localhost:8080",
    },
  },
});

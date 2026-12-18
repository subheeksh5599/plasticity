import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// Served under the landing at /dashboard/. Fonts come from the landing's own /assets.
export default defineConfig({
  base: "/dashboard/",
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { proxy: { "/assets": "http://127.0.0.1:4310" } },
  build: {
    outDir: "../site/dashboard",
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: { output: { manualChunks: { stellar: ["@stellar/stellar-sdk"], charts: ["recharts"] } } },
  },
});

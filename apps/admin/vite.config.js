import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Deployable independently at "/" (Cloudflare Pages: admin.nexmine.com)
// OR at "/admin/" on the unified preview server via VITE_BASE_PATH=/admin/
export default defineConfig({
  base: process.env.VITE_BASE_PATH || "/",
  plugins: [react()],
  server: {
    port: 5174,
    host: "0.0.0.0",
    allowedHosts: true,
    proxy: {
      "/api": "http://127.0.0.1:3000",
      "/health": "http://127.0.0.1:3000",
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  server: {
    host: "0.0.0.0",
    port: 5175,
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions:{output:{assetFileNames:a=>a.name?.endsWith(".mjs")?"assets/[name]-[hash].js":"assets/[name]-[hash][extname]"}} ,
  },
});

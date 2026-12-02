import { defineConfig } from "vite";

export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/matrix-js-sdk") || id.includes("node_modules\\matrix-js-sdk")) {
            return "matrix-sdk";
          }
          if (
            id.includes("node_modules/markdown-it") || id.includes("node_modules\\markdown-it") ||
            id.includes("node_modules/highlight.js") || id.includes("node_modules\\highlight.js") ||
            id.includes("node_modules/dompurify") || id.includes("node_modules\\dompurify")
          ) {
            return "markdown-vendor";
          }
          if (
            id.includes("node_modules/qrcode") || id.includes("node_modules\\qrcode") ||
            id.includes("node_modules/jsqr") || id.includes("node_modules\\jsqr")
          ) {
            return "qr-vendor";
          }
        },
      },
    },
  },
});

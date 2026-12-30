import { defineConfig, type Plugin } from "vite";
import { readdirSync, readFileSync } from "node:fs";

/** Fonts, character maps and image decoders PDF.js loads on demand, served from the app itself. */
function pdfResources(): Plugin {
  return {
    name: "pdfjs-resources",
    apply: "build",
    generateBundle() {
      for (const folder of ["cmaps", "standard_fonts", "wasm"]) {
        // QuickJS only runs scripts inside documents, which KoalaChat never does.
        for (const name of readdirSync(`node_modules/pdfjs-dist/${folder}`).filter((file) => !/quickjs/iu.test(file))) {
          this.emitFile({ type: "asset", fileName: `pdfjs/${folder}/${name}`, source: readFileSync(`node_modules/pdfjs-dist/${folder}/${name}`) });
        }
      }
    },
  };
}

const pkgVersion = JSON.parse(readFileSync("package.json", "utf8")).version as string;

const webCspMeta =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self'; " +
  "connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*; " +
  "worker-src 'self' blob:; object-src 'none'; form-action 'none'; base-uri 'self'";

function webCspFallback(): Plugin {
  return {
    name: "web-csp-fallback",
    apply: "build",
    transformIndexHtml(html, ctx) {
      if (!ctx.path.endsWith("index.html")) return html;
      return html.replace(
        "<head>",
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${webCspMeta}">`,
      );
    },
  };
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkgVersion),
  },
  plugins: [pdfResources(), webCspFallback()],
  build: {
    rollupOptions: {
      input: { app: "index.html", pet: "pet.html", overlay: "overlay.html" },
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/matrix-js-sdk") || id.includes("node_modules\\matrix-js-sdk")) {
            return "matrix-sdk";
          }
          if (id.includes("node_modules/livekit-client") || id.includes("node_modules\\livekit-client")) {
            return "livekit";
          }
          if (
            id.includes("node_modules/highlight.js") || id.includes("node_modules\\highlight.js")
          ) {
            return "hljs-vendor";
          }
          if (
            id.includes("node_modules/markdown-it") || id.includes("node_modules\\markdown-it") ||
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

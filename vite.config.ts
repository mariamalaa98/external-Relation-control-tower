import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { buildInfoDefines } from "./Webresource/kit/buildInfo";

const root = path.dirname(fileURLToPath(import.meta.url));

const crossEnvClient = path.join(root, "src/data/crossEnvClient.ts");

/**
 * The Dataverse file upload reaches the player with two content types:
 * the connector header `content-type` and `Content-Type`, then the binary
 * Blob type is appended as well. Dataverse rejects
 * `application/octet-stream, application/octet-stream`.
 * Keep one header and an untyped blob so the file column accepts the body.
 */
function singleFileContentType() {
  return {
    name: "single-file-content-type",
    transform(code: string, id: string) {
      const file = id.replace(/\\/g, "/");
      if (file.includes("/runtimeDataClient.js") && code.includes("type: 'application/octet-stream'")) {
        return code.replace(
          "new Blob([config.body], { type: 'application/octet-stream' })",
          "new Blob([config.body])",
        );
      }
      if (file.includes("/connectorDataOperationExecutor.js") && code.includes("bodyParam instanceof Uint8Array")) {
        return code.replace(
          `const resolvedHeaders = bodyParam instanceof Uint8Array
                ? { ...(headers ?? {}), 'Content-Type': 'application/octet-stream' }
                : headers;`,
          `const resolvedHeaders = bodyParam instanceof Uint8Array
                ? Object.assign(Object.fromEntries(Object.entries(headers ?? {}).filter(([key]) => key.toLowerCase() !== 'content-type')), { 'Content-Type': 'application/octet-stream' })
                : headers;`,
        );
      }
      return null;
    },
  };
}

export default defineConfig({
  base: "./",
  define: buildInfoDefines(root, "Code App"),
  plugins: [
    react(),
    {
      name: "cross-env-dataverse",
      enforce: "pre",
      resolveId(source, importer) {
        if (source !== "@microsoft/power-apps/data") return null;
        const from = (importer || "").replace(/\\/g, "/");
        if (from.endsWith("/MicrosoftDataverseService.ts")) return null;
        return crossEnvClient;
      },
    },
    singleFileContentType(),
  ],
  optimizeDeps: {
    exclude: ["@microsoft/power-apps"],
  },
  build: {
    outDir: "dist",
    assetsDir: "assets",
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
  server: { port: 5173, open: true },
});

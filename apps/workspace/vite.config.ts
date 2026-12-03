import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  envDir: "..",
  // Private workspace packages export source and keep React 18 development
  // installs for their standalone Harness-compatible tests. The Workspace
  // browser itself owns React 19, so all source imports must resolve through
  // this composition root instead of bundling a second React dispatcher.
  resolve: {
    // The shared engine also imports SDK peers; resolve them in this application
    // so its services and plugins use the same React 19 / Redi context.
    dedupe: [
      "react",
      "react-dom",
      "@univerjs-labs/html-view",
      "@univerjs-labs/html-view-renderer",
      "@univerjs-labs/binding-engine",
      "@univerjs/core",
      "@univerjs-pro/engine-formula",
      "@univerjs/docs",
      "@univerjs/sheets",
      "@univerjs/sheets-formula",
      "@univerjs/engine-render",
      "@univerjs/network",
      "@univerjs-pro/collaboration",
      "@univerjs-pro/collaboration-client",
      "@univerjs-pro/collaboration-client-ui",
      "@univerjs-pro/license",
    ],
  },
  plugins: [
    tanstackRouter({
      target: "react",
      routesDirectory: "./src/routes",
      generatedRouteTree: "./src/routeTree.gen.ts",
      autoCodeSplitting: true,
    }),
    react(),
    tailwindcss(),
  ],
  server: {
    host: "127.0.0.1",
    proxy: (() => {
      const target = `http://127.0.0.1:${process.env.WORKSPACE_DEV_API_PORT ?? "3020"}`;
      return {
        "/api": {
          target,
          ws: true,
        },
        "^/apps/[^/]+/run(?:[?]|$)": target,
        "/api-docs": target,
        "/openapi.yaml": target,
        "/.well-known": target,
        "/universer-api": {
          target,
          ws: true,
        },
        // The gateway accepts browsers only when Host and Origin match MCP_PUBLIC_URL,
        // so keep the Vite Host and set the local gateway's MCP_PUBLIC_URL to this origin plus /mcp.
        "/mcp": {
          target: `http://127.0.0.1:${process.env.WORKSPACE_DEV_MCP_PORT ?? "3000"}`,
          changeOrigin: false,
        },
      };
    })(),
  },
  build: {
    outDir: "../dist/public",
    emptyOutDir: true,
  },
});

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle for a future Docker/K8s host in mainland
  // China (NEXT_OUTPUT=standalone bun run build). Off by default: Vercel
  // doesn't need it and `next start` (used by the e2e suite) refuses it.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  cacheComponents: true,
  partialPrefetching: true,
  // exceljs pulls in Node-only deps; keep it out of the server bundle.
  serverExternalPackages: ["exceljs"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
      // The in-app manual (docs/manual/*.md) is imported as plain strings.
      "*.md": { type: "text" },
    },
  },
};

export default nextConfig;

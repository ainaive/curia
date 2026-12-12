import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle: lets the same build move from Vercel to a
  // Docker/K8s host in mainland China later without code changes.
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  // exceljs pulls in Node-only deps; keep it out of the server bundle.
  serverExternalPackages: ["exceljs"],
  async redirects() {
    return [{ source: "/", destination: "/requirements", permanent: false }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

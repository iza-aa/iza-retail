import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @powersync/web ships wa-sqlite (WASM) + workers — needs asyncWebAssembly
  // and must stay out of the server bundle (it's browser/IndexedDB-only).
  // Assets are pre-copied to /public/@powersync via `npx powersync-web copy-assets`.
  webpack: (config, { isServer }) => {
    config.experiments = { ...config.experiments, asyncWebAssembly: true, topLevelAwait: true };
    if (isServer) {
      config.externals = [...(config.externals ?? []), "@powersync/web", "@journeyapps/wa-sqlite"];
    }
    return config;
  },
  turbopack: {},
};

export default nextConfig;

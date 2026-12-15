import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // pg is a native-ish Node package; keep it out of the bundler so it is required at runtime.
  serverExternalPackages: ['pg'],
  // A static export for the APK: the canvas game is all client-side, and the API routes are the
  // leaderboard — so the APK ships without them and the game's store falls back to the device
  // (lib/offline.ts). The routes are moved aside first (scripts/export-static.mjs), because
  // output: 'export' cannot hold a dynamic route at all.
  ...(process.env.STATIC_EXPORT
    ? {
        output: 'export',
        images: { unoptimized: true },
        // The APK serves the export from file:///android_asset/public/ — a scheme with no root to
        // resolve '/_next/...' against. Relative paths resolve from the page, so the build is
        // emitted with './_next/...' and the page loads from the device itself.
        assetPrefix: './',
        trailingSlash: true,
      }
    : {}),
};

export default nextConfig;

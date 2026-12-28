import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/silero-assets/:path*",
      headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
    }];
  },
  // dev: allow HMR from the dashboard subdomain (dashboard.localhost)
  allowedDevOrigins: ["dashboard.localhost", "*.localhost"],
  images: { formats: ["image/avif", "image/webp"] },
  serverExternalPackages: ["heic-convert", "heic-decode", "libheif-js"],
};

export default nextConfig;

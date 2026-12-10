import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // dev: allow HMR from the dashboard subdomain (dashboard.localhost)
  allowedDevOrigins: ["dashboard.localhost", "*.localhost"],
  images: { formats: ["image/avif", "image/webp"] },
};

export default nextConfig;

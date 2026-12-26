import type { NextConfig } from "next";

const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Content-Security-Policy-Report-Only",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.anthropic.com https://*.fal.ai",
      "media-src 'self' blob: https://*.supabase.co",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  // Lets a page that was left open notice a new release.
  env: { STUDIO_VERSION: process.env.VERCEL_GIT_COMMIT_SHA ?? "" },
  experimental: {
    // Going back to a page you just saw is instant. Saving anything still refreshes it.
    staleTimes: { dynamic: 30 },
    // An ad is sent with its product photo and logo. Both are made smaller first.
    serverActions: { bodySizeLimit: "4mb" },
  },
  // The video editor is a large program, so only the route that uses it carries it.
  serverExternalPackages: ["ffmpeg-static"],
  outputFileTracingIncludes: {
    "/api/cron/film": [
      "./node_modules/ffmpeg-static/ffmpeg",
      "./assets/fonts/montserrat.ttf",
      "./assets/fonts/ethiopic.ttf",
    ],
    "/api/series/[[]id]/artwork": ["./assets/fonts/*.ttf"],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;

import type { NextConfig } from "next";

const IS_STATIC_DEMO = process.env.STATIC_DEMO === "1";
const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/+$/, "");

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net https://fastly.jsdelivr.net https://unpkg.com",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data: blob:",
  "media-src 'self' https: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https: http://127.0.0.1:* http://localhost:*",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  ...(IS_STATIC_DEMO
    ? {
        output: "export",
        trailingSlash: true,
        images: { unoptimized: true },
        ...(BASE_PATH ? { basePath: BASE_PATH } : {}),
      }
    : {
        ...(process.env.STANDALONE_BUILD === "1" ? { output: "standalone" } : {}),
        outputFileTracingExcludes: {
          "*": [
            "./data/**",
            "./content/**",
            "./tests/**",
            "./README.md",
          ],
        },
        async headers() {
          return [
            {
              source: "/:path*",
              headers: [
                { key: "X-Content-Type-Options", value: "nosniff" },
                { key: "X-DNS-Prefetch-Control", value: "off" },
                { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
                { key: "X-Frame-Options", value: "SAMEORIGIN" },
                { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
                { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
              ],
            },
          ];
        },
      }),
};

export default nextConfig;

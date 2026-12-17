import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // 통합 2단계: 프런트 임시 정책 경로 → 백엔드 정책 라우트(링크·북마크 보존, 임시 리다이렉트)
  async redirects() {
    return [
      // Production-only canonical hosts; protected Preview deployments keep their existing URLs.
      ...(process.env.VERCEL_ENV === "production" ? [
        { source: "/", has: [{ type: "host" as const, value: "admin\\.nazirticket\\.com" }], destination: "/admin", permanent: false },
        { source: "/admin/:path*", has: [{ type: "host" as const, value: "nazirticket\\.com" }], destination: "https://admin.nazirticket.com/admin/:path*", permanent: false },
      ] : []),
      { source: "/policies/terms", destination: "/terms", permanent: false },
      { source: "/policies/privacy", destination: "/privacy", permanent: false },
      { source: "/policies/refund", destination: "/refund-policy", permanent: false },
    ];
  },
  async headers() {
    return [{ source: "/:path*", has: [{ type: "host", value: "admin\\.nazirticket\\.com" }], headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }];
  },
  partialPrefetching: true,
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

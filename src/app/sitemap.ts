import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  return process.env.VERCEL_ENV === "production" ? [{ url: "https://nazirticket.com/" }] : [];
}

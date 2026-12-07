import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  async rewrites() {
    return [
      {
        source: "/opds",
        destination: `${process.env.BOOKS_API_URL || "http://localhost:8000"}/opds`,
      },
      {
        // AI requests use the dedicated route and its longer inference timeout.
        source: "/api/:path((?!ai/|obsidian/settings(?:/|$)|koreader/settings(?:/|$)).*)",
        destination: `${process.env.BOOKS_API_URL || "http://localhost:8000"}/api/:path*`,
      },
    ];
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "covers.openlibrary.org",
      },
      {
        protocol: "https",
        hostname: "books.google.com",
      },
      {
        protocol: "https",
        hostname: "books.googleusercontent.com",
      },
      {
        protocol: "https",
        hostname: "m.media-amazon.com",
      },
      {
        protocol: "https",
        hostname: "i.gr-assets.com",
      },
      {
        protocol: "https",
        hostname: "**.goodreads.com",
      },
    ],
  },
};

export default nextConfig;

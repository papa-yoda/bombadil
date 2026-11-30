import type { Metadata } from "next";
import { Crimson_Pro, Inter } from "next/font/google";
import "./globals.css";
import { AppShell } from "@/components/layout/AppShell";

const serif = Crimson_Pro({ subsets: ["latin"], variable: "--font-serif", display: "swap" });
const sans = Inter({ subsets: ["latin"], variable: "--font-sans", display: "swap" });

export const metadata: Metadata = {
  title: "Bombadil",
  description: "Track books, reading progress, and highlights.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{__html: `(function(){var t;try{t=localStorage.getItem('theme')}catch{}document.documentElement.classList.toggle('dark',t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches))})()`}} />
      </head>
      <body className={`${serif.variable} ${sans.variable} font-[family-name:var(--font-sans)] bg-background text-foreground antialiased`}>
        <AppShell>
          {children}
        </AppShell>
      </body>
    </html>
  );
}

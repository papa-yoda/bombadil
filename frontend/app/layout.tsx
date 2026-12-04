import type { Metadata } from "next";
import "./globals.css";
import { AppShell } from "@/components/layout/AppShell";

export const metadata: Metadata = {
  title: "Bombadil",
  description: "Track books, reading progress, and highlights.",
  icons: {
    icon: "/brand/reading-trail.svg",
    apple: "/brand/apple-touch-icon.png",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{__html: `(function(){var t;try{t=localStorage.getItem('theme')}catch{}document.documentElement.classList.toggle('dark',t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches))})()`}} />
      </head>
      <body className="font-[family-name:var(--font-sans)] bg-background text-foreground antialiased">
        <AppShell>
          {children}
        </AppShell>
      </body>
    </html>
  );
}

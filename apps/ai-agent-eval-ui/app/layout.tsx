import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

// Self-hosted (next/font/local) instead of next/font/google: the latter
// fetches font files from fonts.googleapis.com/fonts.gstatic.com at BUILD
// time, and that fetch is unreliably reachable from inside a Docker build
// (DNS resolution to those hosts is flaky there even though the host
// machine itself reaches them fine) — an intermittent, hard-to-reproduce
// build failure with zero benefit over just vendoring the same files.
// These are the exact latin-subset woff2 files Google Fonts already serves
// for Inter (variable, weights 100-900), Space Grotesk 600/700, and
// JetBrains Mono 400/500 — only the fetch mechanism changed.
const inter = localFont({
  src: "./fonts/inter-variable.woff2",
  variable: "--font-inter",
  weight: "100 900",
});

const spaceGrotesk = localFont({
  src: [
    { path: "./fonts/space-grotesk.woff2", weight: "600" },
    { path: "./fonts/space-grotesk.woff2", weight: "700" },
  ],
  variable: "--font-heading",
});

const jetbrainsMono = localFont({
  src: [
    { path: "./fonts/jetbrains-mono.woff2", weight: "400" },
    { path: "./fonts/jetbrains-mono.woff2", weight: "500" },
  ],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "Evals Dashboard",
  description: "Evals AI agent evaluation dashboard",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${spaceGrotesk.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}

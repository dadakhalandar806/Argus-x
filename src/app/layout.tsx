import type { Metadata, Viewport } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-display",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "ARGUS-X — Intelligent Multi-Object Tracking & Identity Recovery",
  description:
    "Advanced AI video intelligence dashboard: long-horizon multi-object tracking, Kalman motion estimation, appearance-based identity recovery and live behaviour analytics.",
  keywords: ["ARGUS-X", "multi-object tracking", "re-identification", "computer vision", "video analytics"],
  authors: [{ name: "ARGUS-X Vision Lab" }],
};

export const viewport: Viewport = {
  themeColor: "#05080F",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning className="dark">
      <body
        className={`${inter.variable} ${spaceGrotesk.variable} antialiased`}
        style={{ background: "#05080F", color: "#EAF2FF" }}
      >
        {children}
        <Toaster />
      </body>
    </html>
  );
}

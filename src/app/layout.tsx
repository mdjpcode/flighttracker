import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "MAN ↔ PLQ — Family Flight & Transfer Tracker",
  description:
    "Track Manchester to Palanga journeys via Amsterdam or Copenhagen with live connection buffer alerts, transfer checklists, weather, and an optional 3D globe.",
  manifest: "/manifest.json",
};

export const viewport: Viewport = {
  themeColor: "#040914",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable} dark`}>
      <body className="bg-[#040914] font-sans text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}

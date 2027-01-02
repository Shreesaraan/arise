import type { Metadata, Viewport } from "next";
import GlobalLoadingOverlay from "@/components/GlobalLoadingOverlay";
import PwaRegister from "@/components/PwaRegister";
import "./globals.css";

export const metadata: Metadata = {
  title: "ARISE",
  applicationName: "ARISE",
  description:
    "Real-life progression RPG with Gmail authentication and multi-device persistence.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/pwa-512-v3.png", sizes: "512x512", type: "image/png" },
      { url: "/pwa-192-v3.png", sizes: "192x192", type: "image/png" },
      { url: "/favicon.ico", sizes: "48x48", type: "image/x-icon" },
    ],
    shortcut: "/pwa-192-v3.png",
    apple: [{ url: "/pwa-apple-180-v3.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    title: "ARISE",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  themeColor: "#000000",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased dark:bg-[#050811] dark:text-slate-100">
        <PwaRegister />
        <GlobalLoadingOverlay />
        {children}
      </body>
    </html>
  );
}

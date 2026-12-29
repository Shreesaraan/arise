import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ARISE — Build. Evolve. Ascend.",
  description:
    "Real-life progression RPG with Gmail authentication and multi-device persistence.",
  icons: {
    icon: "/logo.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased dark:bg-[#050811] dark:text-slate-100">
        {children}
      </body>
    </html>
  );
}

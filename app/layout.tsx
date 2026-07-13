import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/components/shared/theme-provider";
import { PowerSyncContextProvider } from "@/lib/powersync/provider";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta-sans",
  subsets: ["latin"],
});

// Real monospace for money/quantity figures (POS totals, reports, tables) —
// previously --font-mono aliased the same sans font, so numeric columns
// didn't get tabular-figure alignment despite every amount using font-mono.
const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "IZA Retail",
  description: "Sistem POS multi-toko + manajemen gudang untuk retail frozen food",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "IZA Retail",
  },
};

export const viewport: Viewport = {
  themeColor: "#0a0a0a",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="id"
      className={`${plusJakartaSans.variable} ${jetbrainsMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <PowerSyncContextProvider>
            <TooltipProvider>
              {children}
              <Toaster />
            </TooltipProvider>
          </PowerSyncContextProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}

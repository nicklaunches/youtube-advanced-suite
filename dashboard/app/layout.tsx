import type { Metadata, Viewport } from "next";
import { SiteHeader } from "@/components/layout/site-header";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppShell } from "@/components/vellum/app-shell";
import { THEME_SCRIPT } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Overview | plaudo-yt", template: "%s | plaudo-yt" },
  description: "Your YouTube Studio numbers, kept on your machine.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: a constant string, hashed into the page's CSP by the server. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <a
          href="#main"
          className="skip-link rounded-full bg-card px-4 py-2 text-sm font-medium text-card-foreground shadow-card ring-2 ring-ring"
        >
          Skip to content
        </a>
        <TooltipProvider>
          <AppShell header={<SiteHeader />}>
            <main
              id="main"
              tabIndex={-1}
              className="flex w-full min-w-0 flex-1 flex-col gap-6 px-3 pt-3 pb-8 sm:px-4 md:px-6"
            >
              {children}
            </main>
          </AppShell>
        </TooltipProvider>
      </body>
    </html>
  );
}

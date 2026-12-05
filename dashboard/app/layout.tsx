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
              <footer className="mt-auto pt-2 text-center text-xs text-muted-foreground">
                Made with{" "}
                <span role="img" aria-label="love">
                  ❤️
                </span>{" "}
                by{" "}
                <a
                  href="https://x.com/nicklaunches"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-foreground underline-offset-4 hover:underline"
                >
                  @nicklaunches
                </a>
              </footer>
            </main>
          </AppShell>
        </TooltipProvider>
      </body>
    </html>
  );
}

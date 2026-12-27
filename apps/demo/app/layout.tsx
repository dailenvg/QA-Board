import { PinpointProvider } from "@pinpoint/widget/next";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/ui/ToastProvider";
import { MAIN_PREVIEW, previewMetadata, SITE_NAME } from "@/lib/link-preview";
import { siteUrl } from "@/lib/site-url";
import { THEME_COLOR, THEME_SCRIPT } from "@/lib/theme";
import "./globals.css";

/**
 * Figtree, served from the repo so a build never downloads it (see `fonts/README.md`): one
 * variable file for Latin and Latin Extended, weights 400 to 700.
 */
const figtree = localFont({
  src: "./fonts/Figtree-Variable.woff2",
  weight: "400 700",
  variable: "--font-figtree",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: siteUrl(),
  applicationName: SITE_NAME,
  title: { default: "Squint", template: "%s · Squint" },
  description:
    "Visual review for websites and images. Drop a pin anywhere, leave a comment, and resolve it when it's done.",
  // No og:url here: every page would inherit it and name / as its canonical URL.
  ...previewMetadata(MAIN_PREVIEW),
};

export const viewport: Viewport = {
  themeColor: THEME_COLOR.light,
  // Drawn under a phone's status bar and home indicator: screens keep clear with `--safe-*`.
  viewportFit: "cover",
};

/** `NEXT_PUBLIC_PINPOINT_ENABLED=1` forces the widget on outside Vercel previews (local dev). */
const forceWidget = process.env.NEXT_PUBLIC_PINPOINT_ENABLED === "1" ? true : undefined;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The inline script may switch data-theme before hydration.
    <html lang="en" data-theme="light" className={figtree.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-dvh">
        <a
          href="#main"
          className="sr-only rounded-pill bg-brand px-5 py-3 font-semibold text-on-brand focus:not-sr-only active:bg-brand-hover focus:fixed focus:top-safe-4 focus:left-safe-4 focus:z-50"
        >
          Skip to content
        </a>
        <PinpointProvider {...(forceWidget ? { enabled: true } : {})}>
          <ToastProvider>{children}</ToastProvider>
        </PinpointProvider>
      </body>
    </html>
  );
}

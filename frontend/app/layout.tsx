import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: { default: "TenantFlow", template: "%s · TenantFlow" },
  description: "Your TenantFlow account.",
  icons: { icon: "/favicon.svg" },
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <Link href="/" className="brand" aria-label="TenantFlow home">
            <span className="brand-mark">TF</span>TenantFlow
          </Link>
          <nav aria-label="Account navigation">
            <Link href="/auth/login">Sign in</Link>
            <Link href="/auth/register">Register</Link>
            <Link href="/account">Account</Link>
          </nav>
        </header>
        <main id="main-content" className="page-shell">
          {children}
        </main>
        <footer className="site-footer">TenantFlow · Your workspace starts here.</footer>
      </body>
    </html>
  );
}

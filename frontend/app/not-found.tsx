import Link from "next/link";

export default function NotFound() {
  return (
    <section className="auth-card">
      <div className="eyebrow">Page not found</div>
      <h1>Let&apos;s get you back.</h1>
      <p className="intro">This page is not available.</p>
      <Link className="button" href="/auth/login">
        Go to sign in
      </Link>
    </section>
  );
}

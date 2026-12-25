"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <section className="auth-card">
      <h1>Unable to load this page</h1>
      <p role="alert" className="notice notice-error">
        Please try again in a moment.
      </p>
      <button type="button" onClick={reset}>
        Try again
      </button>
    </section>
  );
}

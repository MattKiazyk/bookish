"use client";

import Link from "next/link";

export default function ManualOrderError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="manual-order-route-error-page">
      <section
        aria-labelledby="manual-order-route-error-heading"
        className="manual-order-route-error-card"
        role="alert"
      >
        <span className="manual-order-kicker">Manual order unavailable</span>
        <h1 id="manual-order-route-error-heading">This page could not be loaded.</h1>
        <p>
          Faire or the local order database may be temporarily unavailable. Try
          again, or return to the order list.
        </p>
        <div className="manual-order-route-error-actions">
          <button onClick={reset} type="button">
            Try again
          </button>
          <Link href="/#orders">Return to orders</Link>
        </div>
      </section>
    </main>
  );
}

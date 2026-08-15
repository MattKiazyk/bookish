import Link from "next/link";

export default function ManualOrderNotFound() {
  return (
    <main className="manual-order-not-found-page">
      <section
        aria-labelledby="manual-order-not-found-heading"
        className="manual-order-not-found-card"
      >
        <span className="manual-order-kicker">Manual order not found</span>
        <h1 id="manual-order-not-found-heading">That order is no longer available.</h1>
        <p>It may have been deleted, or the edit link may be incomplete.</p>
        <Link className="manual-order-not-found-link" href="/#orders">
          Return to orders
        </Link>
      </section>
    </main>
  );
}

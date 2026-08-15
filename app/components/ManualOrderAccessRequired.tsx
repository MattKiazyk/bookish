import Image from "next/image";
import Link from "next/link";

interface ManualOrderAccessRequiredProps {
  message?: string;
}

export function ManualOrderAccessRequired({
  message,
}: ManualOrderAccessRequiredProps) {
  return (
    <main className="manual-order-access-page">
      <nav className="manual-order-page-nav" aria-label="Manual order navigation">
        <Link className="manual-order-brand" href="/#orders" aria-label="Back to orders">
          <Image
            alt="BookishBirdCo"
            className="manual-order-brand-logo"
            height={289}
            priority
            src="/bookishbirdco-logo.png"
            width={700}
          />
        </Link>
        <Link className="manual-order-back-link" href="/#orders">
          <span aria-hidden="true">←</span>
          Back to orders
        </Link>
      </nav>

      <section
        aria-labelledby="manual-order-access-heading"
        className="manual-order-access-card"
      >
        <div className="manual-order-access-mark" aria-hidden="true">
          F
        </div>
        <span className="manual-order-kicker">Faire access required</span>
        <h1 id="manual-order-access-heading">Connect Faire to continue.</h1>
        <p>
          A live, valid Faire connection is required before this page loads any
          products or manual-order details.
        </p>
        {message ? <p className="manual-order-access-message">{message}</p> : null}
        <div className="manual-order-access-actions">
          <Link
            className="manual-order-access-connect-button"
            href="/api/faire/oauth/start"
          >
            Connect Faire
          </Link>
          <Link className="manual-order-access-cancel-link" href="/#orders">
            Return to orders
          </Link>
        </div>
        <p className="manual-order-access-note">
          After approving access in Faire, return to Orders and open the manual
          order again.
        </p>
      </section>
    </main>
  );
}

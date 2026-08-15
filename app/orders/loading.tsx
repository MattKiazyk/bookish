export default function ManualOrderLoading() {
  return (
    <main className="manual-order-loading-page" aria-busy="true">
      <div className="manual-order-loading-card" role="status">
        <span className="manual-order-loading-spinner" aria-hidden="true" />
        <strong>Loading the current Faire catalog…</strong>
        <p>Manual-order information stays hidden until Faire access is verified.</p>
      </div>
    </main>
  );
}

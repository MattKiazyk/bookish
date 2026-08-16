"use client";

import Image from "next/image";
import Link from "next/link";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  ImportedMoney,
  ImportedOrder,
  ImportOrdersResponse,
} from "@/lib/faire/types";
import type {
  ManualOrder,
  ManualOrdersResponse,
} from "@/lib/manual-orders/types";
import {
  ProductMetadataManager,
  type ProductMetadataLoadState,
} from "@/app/components/ProductMetadataManager";
import { PropertyConfigManager } from "@/app/components/PropertyConfigManager";
import type { ProductMetadata } from "@/lib/product-meta/types";
import {
  orderIsPendingShipment,
  resolveProductVariantMetadata,
  summarizeOrderComponents,
  summarizeOrdersComponents,
  type OrderComponent,
  type OrderComponentSummary,
  type OrderVariantIssue,
} from "@/lib/orders/component-summary";
import {
  faireOrderToWorkspaceOrder,
  manualOrderToWorkspaceOrder,
  type WorkspaceOrder,
  type WorkspaceOrderSource,
} from "@/lib/orders/workspace-order";

type OrderFilter = "ALL" | "NEW" | "OPEN" | "SHIPPED" | "DRAFT";
type OrderSourceFilter = "ALL" | WorkspaceOrderSource;
type WorkspaceTab = "orders" | "products" | "config";
const EMPTY_PRODUCT_METADATA: ProductMetadata[] = [];

interface OrdersDashboardProps {
  applicationConfigured: boolean;
  connectionConfigured: boolean;
  connectionSource?: "api_token" | "oauth" | "environment" | null;
  initialManualOrders: ManualOrder[];
  manualOrdersAuthorized: boolean;
  oauthError?: string | null;
  missingEnvironment: string[];
}

const orderFilters: Array<{ value: OrderFilter; label: string }> = [
  { value: "OPEN", label: "In progress" },
  { value: "NEW", label: "New" },
  { value: "SHIPPED", label: "Shipped" },
  { value: "DRAFT", label: "Drafts" },
  { value: "ALL", label: "All orders" },
];

const orderSourceFilters: Array<{
  value: OrderSourceFilter;
  label: string;
}> = [
  { value: "ALL", label: "All sources" },
  { value: "faire", label: "Faire" },
  { value: "manual", label: "Manual" },
];

const componentLabels: Record<OrderComponent, string> = {
  stand: "Stands",
  backing: "Backings",
  words: "Words",
};

function componentSummaryGroups(summary: OrderComponentSummary) {
  return (Object.entries(componentLabels) as Array<[OrderComponent, string]>)
    .map(([key, label]) => ({
      key,
      label,
      totals: summary[key],
      missingProducts: summary.missing[key],
    }))
    .filter((group) => group.totals.length > 0 || group.missingProducts.length > 0);
}

function variantDisplayName(
  variant: ReturnType<typeof resolveProductVariantMetadata>,
  fallback: string | null,
): string {
  if (variant?.isDefault) return "Default";
  return variant?.variantName || fallback || "Unknown variant";
}

function variantIssueMessage(issue: OrderVariantIssue): string {
  switch (issue.reason) {
    case "product_id_missing":
      return "Faire did not provide a product ID for this order line.";
    case "product_metadata_missing":
      return "This product is not in the current Faire catalog.";
    case "variant_id_required":
      return "This multi-variant product does not include a variant ID.";
    case "variant_metadata_missing":
      return "This variant is not available in the synced product metadata.";
    case "variant_metadata_required":
      return "This variant is new and its production metadata has not been configured.";
  }
}

const workspaceTabs: Array<{ value: WorkspaceTab; label: string }> = [
  { value: "orders", label: "Orders" },
  { value: "products", label: "Products" },
  { value: "config", label: "Config" },
];

const openStates = new Set([
  "PROCESSING",
  "BACKORDERED",
  "PENDING_RETAILER_CONFIRMATION",
]);
const shippedStates = new Set(["PRE_TRANSIT", "IN_TRANSIT", "DELIVERED"]);

function statusLabel(status: string | null): string {
  if (!status) return "Status unavailable";
  return status
    .toLowerCase()
    .split("_")
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function statusTone(status: string | null): string {
  if (status === "DRAFT") return "draft";
  if (status === "NEW") return "new";
  if (shippedStates.has(status ?? "")) return "shipped";
  if (status === "CANCELED") return "canceled";
  return "open";
}

function formatDate(value: string | null, includeTime = false): string {
  if (!value) return "Date unavailable";
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = dateOnly
    ? new Date(
        Number(dateOnly[1]),
        Number(dateOnly[2]) - 1,
        Number(dateOnly[3]),
      )
    : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(includeTime ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(date);
}

function formatMoney(money: ImportedMoney | null): string {
  if (!money) return "—";
  const currency = money.currencyCode?.toUpperCase();
  if (!currency) return (money.amountMinor / 100).toFixed(2);

  try {
    const formatter = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
    });
    const minorDigits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return formatter.format(money.amountMinor / 10 ** minorDigits);
  } catch {
    return `${currency} ${(money.amountMinor / 100).toFixed(2)}`;
  }
}

function orderName(order: WorkspaceOrder): string {
  return (
    order.retailer.name ||
    order.shippingAddress?.company ||
    order.shippingAddress?.name ||
    "Retailer unavailable"
  );
}

function orderLocation(order: WorkspaceOrder): string {
  const address = order.shippingAddress;
  if (!address) return "Shipping location unavailable";
  const location = [address.city, address.region, address.countryCode].filter(Boolean);
  return location.length ? location.join(", ") : "Shipping location unavailable";
}

function orderMatchesFilter(order: WorkspaceOrder, filter: OrderFilter): boolean {
  if (filter === "ALL") return true;
  if (filter === "DRAFT") return order.state === "DRAFT";
  if (filter === "NEW") return order.state === "NEW";
  if (filter === "OPEN") return openStates.has(order.state ?? "");
  return shippedStates.has(order.state ?? "");
}

function orderMatchesSearch(
  order: WorkspaceOrder,
  query: string,
  productMetadataById: ReadonlyMap<string, ProductMetadata>,
): boolean {
  if (!query) return true;
  const searchable = [
    order.id,
    order.sourceId,
    order.displayId,
    order.poNumber,
    orderName(order),
    orderLocation(order),
    ...order.items.flatMap((item) => [
      item.productName,
      item.productId
        ? productMetadataById.get(item.productId)?.productName
        : null,
      item.variantName,
      item.sku,
      item.productId,
      item.variantId,
    ]),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return searchable.includes(query);
}

function orderTimestamp(order: WorkspaceOrder): number {
  const value = order.orderDate || order.updatedAt || order.createdAt;
  const timestamp = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export function OrdersDashboard({
  applicationConfigured,
  connectionConfigured,
  connectionSource,
  initialManualOrders,
  manualOrdersAuthorized,
  oauthError,
  missingEnvironment,
}: OrdersDashboardProps) {
  const [faireOrders, setFaireOrders] = useState<ImportedOrder[]>([]);
  const [manualOrders, setManualOrders] =
    useState<ManualOrder[]>(initialManualOrders);
  const [productMetadata, setProductMetadata] = useState<ProductMetadata[]>([]);
  const [productMetadataLoadState, setProductMetadataLoadState] =
    useState<ProductMetadataLoadState>(
      connectionConfigured ? "loading" : "idle",
    );
  const [productMetadataRefreshVersion, setProductMetadataRefreshVersion] =
    useState(0);
  const [requestedProductId, setRequestedProductId] = useState<string | null>(null);
  const [requestedVariantId, setRequestedVariantId] = useState<string | null>(null);
  const [missingComponentDialog, setMissingComponentDialog] = useState<{
    orderId: string | null;
    component: OrderComponent;
  } | null>(null);
  const [variantIssueDialog, setVariantIssueDialog] = useState<{
    orderId: string | null;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("orders");
  const [filter, setFilter] = useState<OrderFilter>("OPEN");
  const [sourceFilter, setSourceFilter] = useState<OrderSourceFilter>("ALL");
  const [search, setSearch] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importSummary, setImportSummary] = useState<{
    importedAt: string;
    pageCount: number;
  } | null>(null);
  const refreshedManualOrdersAfterProductSync = useRef(false);
  const visibleProductMetadata = connectionConfigured
    ? productMetadata
    : EMPTY_PRODUCT_METADATA;
  const orders = useMemo(
    () =>
      [
        ...faireOrders.map(faireOrderToWorkspaceOrder),
        ...manualOrders.map(manualOrderToWorkspaceOrder),
      ].sort((left, right) => orderTimestamp(right) - orderTimestamp(left)),
    [faireOrders, manualOrders],
  );
  const productMetadataById = useMemo(
    () =>
      new Map(
        visibleProductMetadata.map((product) => [product.productId, product]),
      ),
    [visibleProductMetadata],
  );
  const totalProductLines = useMemo(
    () => orders.reduce((total, order) => total + order.itemCount, 0),
    [orders],
  );
  const totalUnits = useMemo(
    () => orders.reduce((total, order) => total + order.totalQuantity, 0),
    [orders],
  );
  const filteredOrders = useMemo(() => {
    const normalizedQuery = search.trim().toLowerCase();
    return orders.filter(
      (order) =>
        orderMatchesFilter(order, filter) &&
        (sourceFilter === "ALL" || order.source === sourceFilter) &&
        orderMatchesSearch(order, normalizedQuery, productMetadataById),
    );
  }, [filter, orders, productMetadataById, search, sourceFilter]);
  const unshippedOrders = useMemo(
    () => orders.filter(orderIsPendingShipment),
    [orders],
  );
  const unshippedComponentSummary = useMemo(
    () => summarizeOrdersComponents(unshippedOrders, productMetadataById),
    [productMetadataById, unshippedOrders],
  );
  const unshippedComponentGroups = useMemo(
    () => componentSummaryGroups(unshippedComponentSummary),
    [unshippedComponentSummary],
  );
  const missingComponentDialogData = useMemo(() => {
    if (!missingComponentDialog) return null;
    const order = missingComponentDialog.orderId
      ? orders.find((candidate) => candidate.id === missingComponentDialog.orderId) ?? null
      : null;
    if (missingComponentDialog.orderId && !order) return null;
    const scopedOrders = order ? [order] : unshippedOrders;
    const summary = summarizeOrdersComponents(scopedOrders, productMetadataById);
    const products = summary.missing[missingComponentDialog.component];
    if (products.length === 0) return null;

    return {
      order,
      orderCount: scopedOrders.length,
      component: missingComponentDialog.component,
      products,
    };
  }, [missingComponentDialog, orders, productMetadataById, unshippedOrders]);
  const variantIssueDialogData = useMemo(() => {
    if (!variantIssueDialog) return null;
    const order = variantIssueDialog.orderId
      ? orders.find((candidate) => candidate.id === variantIssueDialog.orderId) ?? null
      : null;
    if (variantIssueDialog.orderId && !order) return null;
    const scopedOrders = order ? [order] : unshippedOrders;
    const issues = summarizeOrdersComponents(
      scopedOrders,
      productMetadataById,
    ).variantIssues;
    if (issues.length === 0) return null;

    return { order, orderCount: scopedOrders.length, issues };
  }, [orders, productMetadataById, unshippedOrders, variantIssueDialog]);
  const clearRequestedProduct = useCallback(() => {
    setRequestedProductId(null);
    setRequestedVariantId(null);
  }, []);

  const editProductVariant = useCallback(
    (productId: string, variantId: string | null) => {
      setRequestedProductId(productId);
      setRequestedVariantId(variantId);
      setActiveTab("products");
    },
    [],
  );

  useEffect(() => {
    if (!missingComponentDialog) return;

    function closeOnEscape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setMissingComponentDialog(null);
    }

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [missingComponentDialog]);

  useEffect(() => {
    if (!variantIssueDialog) return;

    function closeOnEscape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setVariantIssueDialog(null);
    }

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [variantIssueDialog]);

  useEffect(() => {
    if (
      !manualOrdersAuthorized ||
      productMetadataLoadState !== "ready" ||
      refreshedManualOrdersAfterProductSync.current
    ) {
      return;
    }

    refreshedManualOrdersAfterProductSync.current = true;
    let cancelled = false;
    void (async () => {
      const response = await fetch("/api/manual-orders", {
        headers: { Accept: "application/json" },
      }).catch(() => null);
      if (!response?.ok || cancelled) return;
      const payload = (await response.json().catch(() => null)) as
        | ManualOrdersResponse
        | null;
      if (!cancelled && Array.isArray(payload?.orders)) {
        setManualOrders(payload.orders);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [manualOrdersAuthorized, productMetadataLoadState]);

  async function importOrders() {
    if (!connectionConfigured || isImporting) return;

    setIsImporting(true);
    setError(null);

    try {
      const response = await fetch("/api/faire/orders/import", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      const payload = (await response.json().catch(() => null)) as
        | ImportOrdersResponse
        | { error?: string; message?: string }
        | null;

      if (!response.ok) {
        const message =
          payload && "error" in payload && typeof payload.error === "string"
            ? payload.error
            : payload && "message" in payload && typeof payload.message === "string"
              ? payload.message
              : "Faire could not complete the import. Please try again.";
        throw new Error(message);
      }

      if (!payload || !("orders" in payload) || !Array.isArray(payload.orders)) {
        throw new Error("Faire returned an unexpected response. Please try again.");
      }

      const imported = payload as ImportOrdersResponse;
      setFaireOrders(imported.orders);
      setImportSummary({
        importedAt: imported.importedAt,
        pageCount: imported.pageCount,
      });
      setSearch("");
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Faire could not complete the import. Please try again.",
      );
    } finally {
      setIsImporting(false);
    }
  }

  const importButtonLabel = isImporting
    ? "Importing orders…"
    : connectionConfigured
      ? faireOrders.length
        ? "Refresh Faire orders"
        : "Import Faire orders"
      : applicationConfigured
        ? "Connect Faire to import"
        : "Add app credentials";
  const activeConnectionSource =
    connectionSource ?? (connectionConfigured ? "environment" : null);

  function handleTabKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    currentTab: WorkspaceTab,
  ) {
    const currentIndex = workspaceTabs.findIndex((tab) => tab.value === currentTab);
    let nextIndex: number | null = null;

    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % workspaceTabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + workspaceTabs.length) % workspaceTabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = workspaceTabs.length - 1;
    }

    if (nextIndex === null) return;

    event.preventDefault();
    const nextTab = workspaceTabs[nextIndex].value;
    setActiveTab(nextTab);
    window.requestAnimationFrame(() => {
      document.getElementById(`workspace-tab-${nextTab}`)?.focus();
    });
  }

  const connectionDescription = connectionConfigured
    ? activeConnectionSource === "oauth"
      ? "BookishBirdCo can read your incoming brand orders and product catalog. The connection stays private to this browser."
      : activeConnectionSource === "api_token"
        ? "A Faire API token is loaded from the server environment."
        : "An OAuth access token is loaded from the server environment."
    : null;

  return (
    <main className="app-shell">
      <nav className="topbar" aria-label="Main navigation">
        <a
          className="brand"
          href="#orders"
          aria-label="BookishBirdCo home"
          onClick={() => setActiveTab("orders")}
        >
          <Image
            className="brand-logo"
            src="/bookishbirdco-logo.png"
            alt="BookishBirdCo"
            width={700}
            height={289}
            priority
          />
        </a>

        <div className="workspace-tabs" role="tablist" aria-label="Workspace views">
          {workspaceTabs.map((tab) => (
            <button
              className={`workspace-tab ${activeTab === tab.value ? "active" : ""}`}
              id={`workspace-tab-${tab.value}`}
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.value}
              aria-controls={tab.value}
              tabIndex={activeTab === tab.value ? 0 : -1}
              onClick={() => setActiveTab(tab.value)}
              onKeyDown={(event) => handleTabKeyDown(event, tab.value)}
            >
              {tab.label}
              {tab.value === "products" && visibleProductMetadata.length > 0 && (
                <span className="tab-count">{visibleProductMetadata.length}</span>
              )}
            </button>
          ))}
        </div>

        <div className="faire-nav-control" id="connection">
          {connectionConfigured && activeConnectionSource === "oauth" ? (
            <details className="faire-connection-menu">
              <summary className="nav-connection-button connected">
                <span className="connection-dot" aria-hidden="true" />
                Faire connected
              </summary>
              <div className="connection-popover">
                <strong>Faire is connected.</strong>
                <p>{connectionDescription}</p>
                <div className="connection-actions">
                  <a href="/api/faire/oauth/start">Reconnect</a>
                  <form action="/api/faire/oauth/disconnect" method="post">
                    <button type="submit">Disconnect</button>
                  </form>
                </div>
              </div>
            </details>
          ) : connectionConfigured ? (
            <div className="static-connection-status">
              <span className="nav-connection-button connected">
                <span className="connection-dot" aria-hidden="true" />
                Faire connected
              </span>
              <span className="sr-only">
                Faire is connected. {connectionDescription}
              </span>
            </div>
          ) : applicationConfigured ? (
            <a className="nav-connection-button" href="/api/faire/oauth/start">
              Connect Faire
            </a>
          ) : (
            <span
              className="nav-connection-button disabled"
              aria-disabled="true"
              title="Add Faire credentials to enable connection"
            >
              Connect Faire
            </span>
          )}
        </div>
      </nav>

      <h1 className="sr-only">Bring every order into focus.</h1>

      <div className="workspace" id="workspace">
        <section
          className="orders-section workspace-panel"
          id="orders"
          role="tabpanel"
          aria-labelledby="workspace-tab-orders"
          hidden={activeTab !== "orders"}
        >
          <div className="orders-header">
            <div className="orders-heading-copy">
              <span className="section-kicker">Order workspace</span>
              <h2 id="orders-heading">Orders</h2>
              <p className="orders-session-summary" aria-live="polite">
                {orders.length > 0
                  ? `${orders.length} ${orders.length === 1 ? "order" : "orders"} · ${faireOrders.length} Faire · ${manualOrders.length} manual · ${totalProductLines} product ${totalProductLines === 1 ? "line" : "lines"} · ${totalUnits} ${totalUnits === 1 ? "unit" : "units"}`
                  : manualOrdersAuthorized
                    ? "Create a manual order or import live Faire orders to begin."
                    : "Connect Faire with OAuth to load saved manual orders, or import live Faire orders with a configured connection."}
              </p>
            </div>

            <div className="orders-header-actions">
              <Link
                className="primary-button compact new-order-button"
                href="/orders/new"
              >
                New order
              </Link>
              <div className="orders-import-control">
                <button
                  className="primary-button compact import-orders-button"
                  type="button"
                  onClick={importOrders}
                  disabled={!connectionConfigured || isImporting}
                >
                  {isImporting && <span className="button-spinner" aria-hidden="true" />}
                  <span>{importButtonLabel}</span>
                </button>
                <div className="import-announcer" aria-live="polite">
                  {isImporting && "Following Faire’s order pages securely…"}
                  {!isImporting && importSummary && !error && (
                    <span>
                      Updated {formatDate(importSummary.importedAt, true)} ·{" "}
                      {importSummary.pageCount}{" "}
                      {importSummary.pageCount === 1 ? "page" : "pages"}
                    </span>
                  )}
                  {!isImporting && !importSummary && !error && connectionConfigured && (
                    <span>Ready to load live Faire orders.</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {oauthError && (
            <div className="connection-error-inline" role="alert">
              <div>
                <strong>Faire did not connect.</strong>
                <span>{oauthError}</span>
              </div>
              <a href="/api/faire/oauth/start">Try again</a>
            </div>
          )}

          {error && (
            <div className="error-banner" role="alert">
              <strong>Import paused.</strong>
              <span>{error}</span>
            </div>
          )}

          {!connectionConfigured &&
            !applicationConfigured &&
            missingEnvironment.length > 0 && (
            <div className="setup-note" role="status">
              <span>Add the Faire credentials below to enable connection:</span>
              <div className="environment-list" aria-label="Missing environment values">
                {missingEnvironment.map((name) => (
                  <code key={name}>{name}</code>
                ))}
              </div>
            </div>
          )}

          <div className="orders-toolbar">
            <div className="orders-filter-groups">
              <div className="filter-row" aria-label="Order status filters">
                {orderFilters.map((option) => (
                  <button
                    className={`filter-button ${filter === option.value ? "active" : ""}`}
                    type="button"
                    key={option.value}
                    aria-pressed={filter === option.value}
                    onClick={() => setFilter(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <div className="source-filter-row" aria-label="Order source filters">
                {orderSourceFilters.map((option) => (
                  <button
                    className={`source-filter-button ${sourceFilter === option.value ? "active" : ""}`}
                    type="button"
                    key={option.value}
                    aria-pressed={sourceFilter === option.value}
                    onClick={() => setSourceFilter(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            {orders.length > 0 && (
              <div className="orders-toolbar-end">
                <span className="result-count" aria-live="polite">
                  {filteredOrders.length} of {orders.length} orders
                </span>
                <label className="search-field">
                  <span className="sr-only">Search orders</span>
                  <span aria-hidden="true">⌕</span>
                  <input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Customer, order, PO, SKU or product"
                  />
                </label>
              </div>
            )}
          </div>

          {orders.length > 0 &&
            (unshippedComponentGroups.length > 0 ||
              (productMetadataLoadState === "ready" &&
                unshippedComponentSummary.variantIssues.length > 0)) && (
            <section
              className="production-summary-section"
              aria-label="Summary for orders not yet shipped"
            >
              <div className="production-summary-heading">
                <div>
                  <span>Summary</span>
                  <strong>Unshipped order totals</strong>
                </div>
                <p>
                  {unshippedOrders.length} active {unshippedOrders.length === 1 ? "order" : "orders"}
                  <span aria-hidden="true"> · </span>
                  <span>Shipped, delivered, and canceled excluded</span>
                </p>
              </div>
              {unshippedComponentGroups.length > 0 ? (
                <div
                  className="order-component-summary production-component-summary"
                  aria-label="Component totals across unshipped orders by color"
                >
                  {unshippedComponentGroups.map((group) => (
                    <div className="order-component-group" key={group.key}>
                      <strong>{group.label}</strong>
                      <div className="order-component-pills">
                        {group.totals.map((total) => (
                          <span className="order-component-pill" key={total.color}>
                            <span>{total.color}</span>
                            <b>{total.quantity}</b>
                          </span>
                        ))}
                        {group.missingProducts.length > 0 ? (
                          <button
                            className="order-component-unknown"
                            type="button"
                            aria-haspopup="dialog"
                            onClick={() =>
                              setMissingComponentDialog({
                                orderId: null,
                                component: group.key,
                              })
                            }
                          >
                            <span>Unknown</span>
                            <b>
                              {group.missingProducts.reduce(
                                (total, product) => total + product.quantity,
                                0,
                              )}
                            </b>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
              {productMetadataLoadState === "ready" &&
              unshippedComponentSummary.variantIssues.length > 0 ? (
                <button
                  className="variant-metadata-alert"
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setVariantIssueDialog({ orderId: null })}
                >
                  <span>
                    <strong>Variant metadata needs attention</strong>
                    <small>
                      {unshippedComponentSummary.variantIssues.length}{" "}
                      {unshippedComponentSummary.variantIssues.length === 1
                        ? "variant"
                        : "variants"}{" "}
                      could not be used safely in production totals.
                    </small>
                  </span>
                  <b>
                    {unshippedComponentSummary.variantIssues.reduce(
                      (total, issue) => total + issue.quantity,
                      0,
                    )}
                  </b>
                </button>
              ) : null}
            </section>
          )}

          <div className="orders-content">
          {orders.length === 0 ? (
          <div className="empty-state">
            <div className="empty-orbit" aria-hidden="true">
              <span className="empty-box">F</span>
            </div>
            <span className="empty-kicker">A clean slate</span>
            <h3>Your orders will land here.</h3>
            <p>
              {manualOrdersAuthorized
                ? "Create a manual order from your product catalog, or import live Faire orders."
                : connectionConfigured
                  ? "Import live Faire orders, or start a new order and connect with Faire OAuth to save it."
                  : applicationConfigured
                    ? "Connect Faire to load saved manual orders and import live orders, or start a new order now."
                    : "Add your Faire application credentials to enable connection, or start a new order now."}
            </p>
            <div className="empty-state-actions">
              <Link className="secondary-button new-order-empty-button" href="/orders/new">
                New order
              </Link>
              {connectionConfigured ? (
                <button
                  className="secondary-button"
                  type="button"
                  onClick={importOrders}
                  disabled={isImporting}
                >
                  {importButtonLabel}
                </button>
              ) : applicationConfigured ? (
                <a className="secondary-button" href="/api/faire/oauth/start">
                  Connect Faire
                </a>
              ) : (
                <button className="secondary-button" type="button" disabled>
                  Add app credentials
                </button>
              )}
            </div>
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="no-results">
            <span aria-hidden="true">⌕</span>
            <h3>No orders match this view.</h3>
            <p>Try another status or source, or clear the search.</p>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setFilter("ALL");
                setSourceFilter("ALL");
                setSearch("");
              }}
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className="order-list">
            {filteredOrders.map((order) => {
              const componentSummary = summarizeOrderComponents(
                order,
                productMetadataById,
              );
              const componentGroups = componentSummaryGroups(componentSummary);
              const isManualOrder = order.source === "manual";
              return (
              <article
                className={`order-card ${isManualOrder ? "manual-order-card" : "faire-order-card"}`}
                key={order.id}
              >
                <div className="order-card-header">
                  <div className="order-identity">
                    <div className="order-meta-row">
                      <span className={`order-status ${statusTone(order.state)}`}>
                        {statusLabel(order.state)}
                      </span>
                      <span className={`order-source-badge ${order.source}`}>
                        {isManualOrder ? "Manual" : "Faire"}
                      </span>
                      <span className="order-number">
                        Order {order.displayId || order.sourceId}
                      </span>
                    </div>
                    <h3>{orderName(order)}</h3>
                    <p className="order-context">
                      {isManualOrder ? (
                        <>
                          Order date {formatDate(order.orderDate)}
                          {order.poNumber && (
                            <span className="manual-order-po">
                              {" "}· PO {order.poNumber}
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          {orderLocation(order)} · Received {formatDate(order.createdAt)}
                        </>
                      )}
                    </p>
                  </div>
                  <div className="order-card-controls">
                    <div className="order-totals">
                      <span>{order.totalQuantity} units</span>
                      {!isManualOrder && (
                        <strong>{formatMoney(order.total || order.subtotal)}</strong>
                      )}
                    </div>
                    {order.manualOrderId && (
                      <Link
                        className="manual-order-edit-link"
                        href={`/orders/${encodeURIComponent(order.manualOrderId)}/edit`}
                      >
                        Edit order
                      </Link>
                    )}
                  </div>
                </div>

                {componentGroups.length > 0 ? (
                  <div
                    className="order-component-summary"
                    aria-label="Order component totals by color"
                  >
                    {componentGroups.map((group) => (
                      <div className="order-component-group" key={group.key}>
                        <strong>{group.label}</strong>
                        <div className="order-component-pills">
                          {group.totals.map((total) => (
                            <span className="order-component-pill" key={total.color}>
                              <span>{total.color}</span>
                              <b>{total.quantity}</b>
                            </span>
                          ))}
                          {group.missingProducts.length > 0 ? (
                            <button
                              className="order-component-unknown"
                              type="button"
                              aria-haspopup="dialog"
                              onClick={() =>
                                setMissingComponentDialog({
                                  orderId: order.id,
                                  component: group.key,
                                })
                              }
                            >
                              <span>Unknown</span>
                              <b>
                                {group.missingProducts.reduce(
                                  (total, product) => total + product.quantity,
                                  0,
                                )}
                              </b>
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}

                {productMetadataLoadState === "ready" &&
                componentSummary.variantIssues.length > 0 ? (
                  <button
                    className="variant-metadata-alert order-variant-metadata-alert"
                    type="button"
                    aria-haspopup="dialog"
                    onClick={() => setVariantIssueDialog({ orderId: order.id })}
                  >
                    <span>
                      <strong>Variant metadata needs attention</strong>
                      <small>Open the unmatched order lines.</small>
                    </span>
                    <b>
                      {componentSummary.variantIssues.reduce(
                        (total, issue) => total + issue.quantity,
                        0,
                      )}
                    </b>
                  </button>
                ) : null}

                <details className="order-details">
                  <summary>
                    <span>
                      View {order.itemCount} product {order.itemCount === 1 ? "line" : "lines"}
                    </span>
                    <span className="details-arrow" aria-hidden="true">&#8595;</span>
                  </summary>
                  <div className="line-item-list">
                    {order.items.length ? (
                      order.items.map((item) => {
                        const product = item.productId
                          ? productMetadataById.get(item.productId)
                          : undefined;
                        const variant = resolveProductVariantMetadata(
                          product,
                          item.variantId,
                        );
                        const productName = product?.productName ?? item.productName;
                        const productImageUrl =
                          product?.productImageUrl ?? item.productImageUrl;
                        const displayedVariantName = variantDisplayName(
                          variant,
                          item.variantName,
                        );

                        return (
                          <div className="line-item" key={item.id}>
                            {productImageUrl ? (
                              <Image
                                alt=""
                                className="line-item-product-image"
                                height={48}
                                sizes="48px"
                                src={productImageUrl}
                                width={48}
                              />
                            ) : (
                              <div className="product-monogram" aria-hidden="true">
                                {productName.charAt(0).toUpperCase() || "P"}
                              </div>
                            )}
                            <div className="product-copy">
                              <div className="product-title-row">
                                {product ? (
                                  <button
                                    className="order-product-trigger"
                                    type="button"
                                    onClick={() =>
                                      editProductVariant(
                                        product.productId,
                                        variant?.variantId ?? item.variantId,
                                      )
                                    }
                                    aria-haspopup="dialog"
                                    aria-controls="product-editor"
                                    aria-label={`Edit metadata for ${productName}, ${displayedVariantName}`}
                                  >
                                    <span>{productName}</span>
                                    <span aria-hidden="true">Edit →</span>
                                  </button>
                                ) : (
                                  <h4>{productName}</h4>
                                )}
                                {!isManualOrder && (
                                  <span className="line-price">
                                    {formatMoney(item.totalPrice || item.unitPrice)}
                                  </span>
                                )}
                              </div>
                              <p>
                                {[
                                  displayedVariantName,
                                  !isManualOrder && item.sku ? `SKU ${item.sku}` : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                              <div className="product-facts">
                                <span>Qty {item.quantity}</span>
                                {item.state && <span>{statusLabel(item.state)}</span>}
                                {item.productId && <span>Product {item.productId}</span>}
                                {item.variantId && <span>Variant {item.variantId}</span>}
                              </div>
                              {variant ? (
                                <div
                                  className="order-product-meta"
                                  aria-label="BookishBirdCo custom production metadata"
                                >
                                  <span className="order-product-meta-label">
                                    Custom production metadata
                                  </span>
                                  {variant.needsMetadata ? (
                                    <span className="order-product-meta-warning">
                                      Needs metadata
                                    </span>
                                  ) : null}
                                  {variant.isArchived ? (
                                    <span className="order-product-meta-warning">
                                      Archived variant
                                    </span>
                                  ) : null}
                                  {product?.productType ? (
                                    <span>{product.productType}</span>
                                  ) : null}
                                  {variant.subtype ? (
                                    <span>Subtype · {variant.subtype}</span>
                                  ) : null}
                                  {variant.material ? <span>{variant.material}</span> : null}
                                  {variant.standColor ? (
                                    <span>Stand color · {variant.standColor}</span>
                                  ) : null}
                                  {variant.backingColor ? (
                                    <span>Backing color · {variant.backingColor}</span>
                                  ) : null}
                                  {variant.wordsColor ? (
                                    <span>Words color · {variant.wordsColor}</span>
                                  ) : null}
                                  {variant.hasStand ? <span>Stand</span> : null}
                                  {variant.hasSticker ? <span>Sticker</span> : null}
                                  {variant.hasBacking ? <span>Backing</span> : null}
                                </div>
                              ) : productMetadataLoadState === "loading" ? (
                                <p className="order-product-meta-missing">
                                  Loading products from Faire…
                                </p>
                              ) : productMetadataLoadState === "error" ? (
                                <p className="order-product-meta-missing">
                                  Faire products are currently unavailable.
                                </p>
                              ) : productMetadataLoadState === "idle" ? (
                                <p className="order-product-meta-missing">
                                  Connect Faire to load product metadata.
                                </p>
                              ) : (
                                <p className="order-product-meta-missing">
                                  {product
                                    ? item.variantId
                                      ? `No metadata matches variant ${item.variantId}.`
                                      : "This multi-variant product needs a variant ID."
                                    : "No custom metadata for this product ID."}
                                </p>
                              )}
                              {item.customizations.length > 0 && (
                                <div className="customization-list">
                                  {item.customizations.map((customization, index) => (
                                    <span key={`${customization.name}-${index}`}>
                                      {customization.name}: {customization.value}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <p className="missing-items">This order has no product lines.</p>
                    )}
                  </div>
                </details>
              </article>
              );
            })}
          </div>
        )}
          </div>
        </section>

        <div
          className="workspace-panel"
          id="products"
          role="tabpanel"
          aria-labelledby="workspace-tab-products"
          hidden={activeTab !== "products"}
        >
          <ProductMetadataManager
            products={visibleProductMetadata}
            applicationConfigured={applicationConfigured}
            faireConnected={connectionConfigured}
            refreshVersion={productMetadataRefreshVersion}
            requestedProductId={requestedProductId}
            requestedVariantId={requestedVariantId}
            onProductsChange={setProductMetadata}
            onLoadStateChange={setProductMetadataLoadState}
            onRequestedProductHandled={clearRequestedProduct}
          />
        </div>

        <div
          className="workspace-panel"
          id="config"
          role="tabpanel"
          aria-labelledby="workspace-tab-config"
          hidden={activeTab !== "config"}
        >
          <PropertyConfigManager
            active={activeTab === "config"}
            applicationConfigured={applicationConfigured}
            faireConnected={connectionConfigured}
            onConfigSaved={() =>
              setProductMetadataRefreshVersion((version) => version + 1)
            }
          />
        </div>
      </div>

      {missingComponentDialogData && (
        <div
          className="unknown-component-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target) {
              setMissingComponentDialog(null);
            }
          }}
        >
          <section
            aria-labelledby="unknown-component-title"
            aria-modal="true"
            className="unknown-component-dialog"
            role="dialog"
          >
            <div className="unknown-component-dialog-header">
              <div>
                <span>Missing product metadata</span>
                <h2 id="unknown-component-title">
                  {componentLabels[missingComponentDialogData.component]} need a color
                </h2>
                <p>
                  {missingComponentDialogData.order
                    ? `Order ${missingComponentDialogData.order.displayId || missingComponentDialogData.order.id}`
                    : `Across ${missingComponentDialogData.orderCount} unshipped ${missingComponentDialogData.orderCount === 1 ? "order" : "orders"}`}
                </p>
              </div>
              <button
                aria-label="Close missing product list"
                className="unknown-component-close"
                type="button"
                onClick={() => setMissingComponentDialog(null)}
              >
                ×
              </button>
            </div>
            <p className="unknown-component-help">
              Select a product to add its {missingComponentDialogData.component} color.
            </p>
            <div className="unknown-component-products">
              {missingComponentDialogData.products.map((product) => {
                const metadata = productMetadataById.get(product.productId);
                const variant = resolveProductVariantMetadata(
                  metadata,
                  product.variantId,
                );
                return (
                  <button
                    className="unknown-component-product"
                    key={`${product.productId}:${product.variantId}`}
                    type="button"
                    onClick={() => {
                      setMissingComponentDialog(null);
                      editProductVariant(product.productId, product.variantId);
                    }}
                  >
                    {metadata?.productImageUrl ? (
                      <Image
                        alt=""
                        className="unknown-component-product-image"
                        height={52}
                        sizes="52px"
                        src={metadata.productImageUrl}
                        width={52}
                      />
                    ) : (
                      <span className="unknown-component-monogram" aria-hidden="true">
                        {product.productName.charAt(0).toUpperCase() || "P"}
                      </span>
                    )}
                    <span className="unknown-component-product-copy">
                      <strong>{product.productName}</strong>
                      <span>
                        {variantDisplayName(variant, product.variantName)} ·{" "}
                        {product.quantity} ordered
                      </span>
                    </span>
                    <span className="unknown-component-edit">Edit →</span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {variantIssueDialogData ? (
        <div
          className="unknown-component-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target) {
              setVariantIssueDialog(null);
            }
          }}
        >
          <section
            aria-labelledby="variant-issue-title"
            aria-modal="true"
            className="unknown-component-dialog variant-issue-dialog"
            role="dialog"
          >
            <div className="unknown-component-dialog-header">
              <div>
                <span>Variant metadata review</span>
                <h2 id="variant-issue-title">Variant details need attention</h2>
                <p>
                  {variantIssueDialogData.order
                    ? `Order ${variantIssueDialogData.order.displayId || variantIssueDialogData.order.id}`
                    : `Across ${variantIssueDialogData.orderCount} unshipped ${variantIssueDialogData.orderCount === 1 ? "order" : "orders"}`}
                </p>
              </div>
              <button
                aria-label="Close variant metadata issue list"
                className="unknown-component-close"
                type="button"
                onClick={() => setVariantIssueDialog(null)}
              >
                ×
              </button>
            </div>
            <p className="unknown-component-help">
              These order lines were left out of production totals instead of
              borrowing metadata from another variant.
            </p>
            <div className="unknown-component-products">
              {variantIssueDialogData.issues.map((issue) => {
                const canOpenProduct = Boolean(
                  issue.productId && productMetadataById.has(issue.productId),
                );
                const content = (
                  <>
                    <span className="unknown-component-monogram" aria-hidden="true">
                      {issue.productName.charAt(0).toUpperCase() || "P"}
                    </span>
                    <span className="unknown-component-product-copy">
                      <strong>{issue.productName}</strong>
                      <span>
                        {issue.variantName || issue.variantId || "Variant unavailable"}
                        {" · "}
                        {issue.quantity} ordered
                      </span>
                      <small>{variantIssueMessage(issue)}</small>
                    </span>
                    {canOpenProduct ? (
                      <span className="unknown-component-edit">Review →</span>
                    ) : null}
                  </>
                );

                return canOpenProduct && issue.productId ? (
                  <button
                    className="unknown-component-product"
                    key={`${issue.reason}:${issue.productId}:${issue.variantId ?? "none"}`}
                    type="button"
                    onClick={() => {
                      setVariantIssueDialog(null);
                      editProductVariant(issue.productId!, issue.variantId);
                    }}
                  >
                    {content}
                  </button>
                ) : (
                  <div
                    className="unknown-component-product unresolved"
                    key={`${issue.reason}:${issue.productId ?? "none"}:${issue.variantId ?? "none"}`}
                  >
                    {content}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      ) : null}

      <footer>
        <span>BookishBirdCo</span>
        <span>Local workspace · Credentials stay server-side</span>
      </footer>
    </main>
  );
}

"use client";

import Image from "next/image";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import type {
  ImportedMoney,
  ImportedOrder,
  ImportOrdersResponse,
} from "@/lib/faire/types";
import { ProductMetadataManager } from "@/app/components/ProductMetadataManager";
import { PropertyConfigManager } from "@/app/components/PropertyConfigManager";
import type { ProductMetadata } from "@/lib/product-meta/types";
import {
  summarizeOrderComponents,
  summarizeOrderSheetRequirements,
  type OrderComponent,
  type OrderSheetRequirementConfiguration,
} from "@/lib/orders/component-summary";

type OrderFilter = "ALL" | "NEW" | "OPEN" | "SHIPPED";
type WorkspaceTab = "orders" | "products" | "config";

interface OrdersDashboardProps {
  applicationConfigured: boolean;
  connectionConfigured: boolean;
  connectionSource?: "api_token" | "oauth" | "environment" | null;
  oauthError?: string | null;
  missingEnvironment: string[];
}

const orderFilters: Array<{ value: OrderFilter; label: string }> = [
  { value: "OPEN", label: "In progress" },
  { value: "NEW", label: "New" },
  { value: "SHIPPED", label: "Shipped" },
  { value: "ALL", label: "All orders" },
];

const componentLabels: Record<OrderComponent, string> = {
  stand: "Stands",
  backing: "Backings",
  words: "Words",
};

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
  if (status === "NEW") return "new";
  if (shippedStates.has(status ?? "")) return "shipped";
  if (status === "CANCELED") return "canceled";
  return "open";
}

function formatDate(value: string | null, includeTime = false): string {
  if (!value) return "Date unavailable";
  const date = new Date(value);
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

function orderName(order: ImportedOrder): string {
  return (
    order.retailer.name ||
    order.shippingAddress?.company ||
    order.shippingAddress?.name ||
    "Retailer unavailable"
  );
}

function orderLocation(order: ImportedOrder): string {
  const address = order.shippingAddress;
  if (!address) return "Shipping location unavailable";
  const location = [address.city, address.region, address.countryCode].filter(Boolean);
  return location.length ? location.join(", ") : "Shipping location unavailable";
}

function orderMatchesFilter(order: ImportedOrder, filter: OrderFilter): boolean {
  if (filter === "ALL") return true;
  if (filter === "NEW") return order.state === "NEW";
  if (filter === "OPEN") return openStates.has(order.state ?? "");
  return shippedStates.has(order.state ?? "");
}

function orderMatchesSearch(order: ImportedOrder, query: string): boolean {
  if (!query) return true;
  const searchable = [
    order.id,
    order.displayId,
    orderName(order),
    orderLocation(order),
    ...order.items.flatMap((item) => [
      item.productName,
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

function orderTimestamp(order: ImportedOrder): number {
  const value = order.updatedAt || order.createdAt;
  const timestamp = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function requirementConfigurationLabel(
  requirement: OrderSheetRequirementConfiguration,
): string {
  return [
    requirement.subtype || requirement.productType || "Product type unavailable",
    requirement.material || "Material unavailable",
  ].join(" · ");
}

export function OrdersDashboard({
  applicationConfigured,
  connectionConfigured,
  connectionSource,
  oauthError,
  missingEnvironment,
}: OrdersDashboardProps) {
  const [orders, setOrders] = useState<ImportedOrder[]>([]);
  const [productMetadata, setProductMetadata] = useState<ProductMetadata[]>([]);
  const [productMetadataLoadState, setProductMetadataLoadState] = useState<
    "loading" | "ready" | "error"
  >("loading");
  const [productMetadataRefreshVersion, setProductMetadataRefreshVersion] =
    useState(0);
  const [requestedProductId, setRequestedProductId] = useState<string | null>(null);
  const [missingComponentDialog, setMissingComponentDialog] = useState<{
    orderId: string;
    component: OrderComponent;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("orders");
  const [filter, setFilter] = useState<OrderFilter>("OPEN");
  const [search, setSearch] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importSummary, setImportSummary] = useState<{
    importedAt: string;
    pageCount: number;
  } | null>(null);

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
        orderMatchesSearch(order, normalizedQuery),
    );
  }, [filter, orders, search]);
  const productMetadataById = useMemo(
    () => new Map(productMetadata.map((product) => [product.productId, product])),
    [productMetadata],
  );
  const missingComponentDialogData = useMemo(() => {
    if (!missingComponentDialog) return null;
    const order = orders.find((candidate) => candidate.id === missingComponentDialog.orderId);
    if (!order) return null;
    const summary = summarizeOrderComponents(order, productMetadataById);
    const products = summary.missing[missingComponentDialog.component];
    if (products.length === 0) return null;

    return {
      order,
      component: missingComponentDialog.component,
      products,
    };
  }, [missingComponentDialog, orders, productMetadataById]);
  const clearRequestedProduct = useCallback(() => setRequestedProductId(null), []);

  useEffect(() => {
    if (!missingComponentDialog) return;

    function closeOnEscape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setMissingComponentDialog(null);
    }

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [missingComponentDialog]);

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
      setOrders(
        [...imported.orders].sort(
          (left, right) => orderTimestamp(right) - orderTimestamp(left),
        ),
      );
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
      ? orders.length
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

  function openConfigTab() {
    setActiveTab("config");
    window.requestAnimationFrame(() => {
      document.getElementById("workspace-tab-config")?.focus();
      document.getElementById("config")?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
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
              {tab.value === "products" && productMetadata.length > 0 && (
                <span className="tab-count">{productMetadata.length}</span>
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

      <h1 className="sr-only">Bring every Faire order you receive into focus.</h1>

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
              <span className="section-kicker">Orders received</span>
              <h2 id="orders-heading">Faire orders</h2>
              <p className="orders-session-summary" aria-live="polite">
                {orders.length > 0
                  ? `${orders.length} ${orders.length === 1 ? "order" : "orders"} · ${totalProductLines} product ${totalProductLines === 1 ? "line" : "lines"} · ${totalUnits} ${totalUnits === 1 ? "unit" : "units"}`
                  : "Orders load live from Faire and stay only in this browser tab for the current session."}
              </p>
            </div>

            <div className="orders-import-control">
              <button
                className="primary-button compact"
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
                    {importSummary.pageCount} {importSummary.pageCount === 1 ? "page" : "pages"}
                  </span>
                )}
                {!isImporting && !importSummary && !error && connectionConfigured && (
                  <span>Ready to load live orders.</span>
                )}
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
            <div className="filter-row" aria-label="Order filters">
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
            {orders.length > 0 && (
              <div className="orders-toolbar-end">
                <span className="result-count" aria-live="polite">
                  {filteredOrders.length} of {orders.length} orders
                </span>
                <label className="search-field">
                  <span className="sr-only">Search imported orders</span>
                  <span aria-hidden="true">⌕</span>
                  <input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Retailer, order, SKU or product"
                  />
                </label>
              </div>
            )}
          </div>

          <div className="orders-content">
          {orders.length === 0 ? (
          <div className="empty-state">
            <div className="empty-orbit" aria-hidden="true">
              <span className="empty-box">F</span>
            </div>
            <span className="empty-kicker">
              {connectionConfigured ? "A clean slate" : "One quick setup"}
            </span>
            <h3>
              {connectionConfigured
                ? "Your Faire orders will land here."
                : "Connect Faire to begin importing."}
            </h3>
            <p>
              {connectionConfigured
                ? "Run the first import. We’ll organize orders by retailer and keep each product line easy to scan."
                : applicationConfigured
                  ? "Use Connect Faire in the navigation, approve read access, and you’ll return here ready to import."
                  : "Add your Faire application ID and secret to the server environment, then restart the site."}
            </p>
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
        ) : filteredOrders.length === 0 ? (
          <div className="no-results">
            <span aria-hidden="true">⌕</span>
            <h3>No orders match this view.</h3>
            <p>Try another status or clear the search.</p>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setFilter("ALL");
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
              const sheetRequirements = summarizeOrderSheetRequirements(
                order,
                productMetadataById,
              );
              const componentGroups = [
                {
                  key: "stand" as const,
                  label: componentLabels.stand,
                  totals: componentSummary.stand,
                  missingProducts: componentSummary.missing.stand,
                },
                {
                  key: "backing" as const,
                  label: componentLabels.backing,
                  totals: componentSummary.backing,
                  missingProducts: componentSummary.missing.backing,
                },
                {
                  key: "words" as const,
                  label: componentLabels.words,
                  totals: componentSummary.words,
                  missingProducts: componentSummary.missing.words,
                },
              ].filter(
                (group) => group.totals.length > 0 || group.missingProducts.length > 0,
              );
              const requirementGroups = (
                Object.entries(componentLabels) as Array<
                  [OrderComponent, string]
                >
              )
                .map(([key, label]) => ({
                  key,
                  label,
                  colors: sheetRequirements[key],
                }))
                .filter((group) => group.colors.length > 0);

              return (
              <article className="order-card" key={order.id}>
                <div className="order-card-header">
                  <div className="order-identity">
                    <div className="order-meta-row">
                      <span className={`order-status ${statusTone(order.state)}`}>
                        {statusLabel(order.state)}
                      </span>
                      <span className="order-number">
                        Order {order.displayId || order.id}
                      </span>
                    </div>
                    <h3>{orderName(order)}</h3>
                    <p>
                      {orderLocation(order)} · Received {formatDate(order.createdAt)}
                    </p>
                  </div>
                  <div className="order-totals">
                    <span>{order.totalQuantity} units</span>
                    <strong>{formatMoney(order.total || order.subtotal)}</strong>
                  </div>
                </div>

                {componentGroups.length > 0 && (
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
                          {group.missingProducts.length > 0 && (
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
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {requirementGroups.length > 0 && (
                  <section
                    className="order-requirements"
                    aria-label="Printing sheet requirements"
                  >
                    <div className="order-requirements-heading">
                      <div>
                        <span>Requirements</span>
                        <strong>Printing sheets needed</strong>
                      </div>
                      <p>Calculated separately for each color and product configuration.</p>
                    </div>
                    <div className="order-requirements-grid">
                      {requirementGroups.map((group) => (
                        <div className="order-requirement-group" key={group.key}>
                          <h4>{group.label}</h4>
                          <div className="order-requirement-colors">
                            {group.colors.map((color) => (
                              <div
                                className="order-requirement-color"
                                key={color.color.toLocaleLowerCase("en-US")}
                              >
                                <div className="order-requirement-color-heading">
                                  <strong>{color.color}</strong>
                                  <span>{color.quantity} required</span>
                                </div>
                                <div className="order-requirement-configurations">
                                  {color.configurations.map((requirement) => (
                                    <div
                                      className="order-requirement-row"
                                      key={[
                                        requirement.productType,
                                        requirement.subtype,
                                        requirement.material,
                                        requirement.maximumPerSheet,
                                      ].join("|")}
                                    >
                                      <span className="order-requirement-config-name">
                                        {requirementConfigurationLabel(requirement)}
                                      </span>
                                      <span>{requirement.quantity} required</span>
                                      {requirement.maximumPerSheet === null ? (
                                        <button
                                          className="missing-maximum-button"
                                          type="button"
                                          onClick={openConfigTab}
                                        >
                                          Maximum missing →
                                        </button>
                                      ) : (
                                        <>
                                          <span>
                                            Max {requirement.maximumPerSheet}/sheet
                                          </span>
                                          <strong>
                                            {requirement.sheets} {requirement.sheets === 1 ? "sheet" : "sheets"}
                                          </strong>
                                        </>
                                      )}
                                    </div>
                                  ))}
                                </div>
                                <div
                                  className={`order-requirement-total ${color.sheets === null ? "pending" : ""}`}
                                >
                                  <span>{color.color} total</span>
                                  {color.sheets === null ? (
                                    <strong>Pending maximum</strong>
                                  ) : (
                                    <strong>
                                      {color.sheets} {color.sheets === 1 ? "sheet" : "sheets"}
                                    </strong>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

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
                        const metadata = item.productId
                          ? productMetadataById.get(item.productId)
                          : undefined;

                        return (
                          <div className="line-item" key={item.id}>
                            {metadata?.productImageUrl ? (
                              <Image
                                alt=""
                                className="line-item-product-image"
                                height={48}
                                sizes="48px"
                                src={metadata.productImageUrl}
                                width={48}
                              />
                            ) : (
                              <div className="product-monogram" aria-hidden="true">
                                {item.productName.charAt(0).toUpperCase() || "P"}
                              </div>
                            )}
                            <div className="product-copy">
                              <div className="product-title-row">
                                {metadata ? (
                                  <button
                                    className="order-product-trigger"
                                    type="button"
                                    onClick={() => setRequestedProductId(metadata.productId)}
                                    aria-haspopup="dialog"
                                    aria-controls="product-editor"
                                    aria-label={`Edit metadata for ${item.productName}`}
                                  >
                                    <span>{item.productName}</span>
                                    <span aria-hidden="true">Edit →</span>
                                  </button>
                                ) : (
                                  <h4>{item.productName}</h4>
                                )}
                                <span className="line-price">
                                  {formatMoney(item.totalPrice || item.unitPrice)}
                                </span>
                              </div>
                              <p>
                                {[item.variantName, item.sku ? `SKU ${item.sku}` : null]
                                  .filter(Boolean)
                                  .join(" · ") || "No variant details"}
                              </p>
                              <div className="product-facts">
                                <span>Qty {item.quantity}</span>
                                <span>{statusLabel(item.state)}</span>
                                {item.productId && <span>Product {item.productId}</span>}
                                {item.variantId && <span>Variant {item.variantId}</span>}
                              </div>
                              {metadata ? (
                                <div
                                  className="order-product-meta"
                                  aria-label="BookishBirdCo product data"
                                >
                                  <span className="order-product-meta-label">
                                    BookishBirdCo data
                                  </span>
                                  {metadata.productType && <span>{metadata.productType}</span>}
                                  {metadata.subtype && (
                                    <span>Subtype · {metadata.subtype}</span>
                                  )}
                                  {metadata.material && <span>{metadata.material}</span>}
                                  {metadata.standColor && (
                                    <span>Stand color · {metadata.standColor}</span>
                                  )}
                                  {metadata.backingColor && (
                                    <span>Backing color · {metadata.backingColor}</span>
                                  )}
                                  {metadata.wordsColor && (
                                    <span>Words color · {metadata.wordsColor}</span>
                                  )}
                                  {metadata.hasStand && (
                                    <span>Stand</span>
                                  )}
                                  {metadata.hasSticker && <span>Sticker</span>}
                                  {metadata.hasBacking && (
                                    <span>Backing</span>
                                  )}
                                </div>
                              ) : productMetadataLoadState === "loading" ? (
                                <p className="order-product-meta-missing">
                                  Loading saved product data…
                                </p>
                              ) : productMetadataLoadState === "error" ? (
                                <p className="order-product-meta-missing">
                                  Saved product data is currently unavailable.
                                </p>
                              ) : (
                                <p className="order-product-meta-missing">
                                  No saved product data for this Faire product ID.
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
                      <p className="missing-items">Faire returned no product lines for this order.</p>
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
            products={productMetadata}
            active={activeTab === "products"}
            faireConnected={connectionConfigured}
            refreshVersion={productMetadataRefreshVersion}
            requestedProductId={requestedProductId}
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
                  Order {missingComponentDialogData.order.displayId || missingComponentDialogData.order.id}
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
                return (
                  <button
                    className="unknown-component-product"
                    key={product.productId}
                    type="button"
                    onClick={() => {
                      setMissingComponentDialog(null);
                      setRequestedProductId(product.productId);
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
                      <span>{product.quantity} ordered</span>
                    </span>
                    <span className="unknown-component-edit">Edit →</span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}

      <footer>
        <span>BookishBirdCo</span>
        <span>Local workspace · Credentials stay server-side</span>
      </footer>
    </main>
  );
}

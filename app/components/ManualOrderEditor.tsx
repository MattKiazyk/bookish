"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  MANUAL_ORDER_STATUSES,
  type ManualOrder,
  type ManualOrderInput,
  type ManualOrderResponse,
  type ManualOrderStatus,
} from "@/lib/manual-orders/types";
import { isValidManualOrderDate } from "@/lib/manual-orders/validation";
import type {
  ProductMetadata,
  ProductVariantMetadata,
} from "@/lib/product-meta/types";
import { ManualOrderAccessRequired } from "./ManualOrderAccessRequired";

interface CreateManualOrderEditorProps {
  mode: "create";
  products: ProductMetadata[];
  initialOrderDate: string;
  initialOrder?: never;
}

interface EditManualOrderEditorProps {
  mode: "edit";
  products: ProductMetadata[];
  initialOrder: ManualOrder;
  initialOrderDate?: never;
}

export type ManualOrderEditorProps =
  | CreateManualOrderEditorProps
  | EditManualOrderEditorProps;

interface EditableOrderLine {
  key: string;
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  variantIsArchived: boolean;
  productType: string | null;
  productImageUrl: string | null;
  quantity: string;
}

type PendingAction = "draft" | "create" | "save" | "delete" | null;
type ApiErrorPayload = { error?: string; message?: string };

const POSITIVE_INTEGER_PATTERN = /^[1-9]\d*$/;

function statusLabel(status: ManualOrderStatus): string {
  return status
    .toLocaleLowerCase("en-US")
    .split("_")
    .map(
      (part) =>
        `${part.charAt(0).toLocaleUpperCase("en-US")}${part.slice(1)}`,
    )
    .join(" ");
}

function productMatchesSearch(product: ProductMetadata, query: string): boolean {
  if (!query) return true;

  return [
    product.productName,
    product.productId,
    product.productType,
    ...product.variants.flatMap((variant) => [
      variant.variantName,
      variant.variantId,
      variant.subtype,
      variant.material,
      variant.standColor,
      variant.backingColor,
      variant.wordsColor,
    ]),
  ]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase("en-US")
    .includes(query);
}

function initialLines(
  order: ManualOrder | null,
  products: readonly ProductMetadata[],
): EditableOrderLine[] {
  if (!order) return [];

  const productsById = new Map(
    products.map((product) => [product.productId, product]),
  );

  return [...order.items]
    .sort((left, right) => left.position - right.position)
    .map((item) => {
      const currentVariant = productsById
        .get(item.productId)
        ?.variants.find((variant) => variant.variantId === item.variantId);
      return {
        key: `stored-${item.id}`,
        productId: item.productId,
        variantId: item.variantId ?? "",
        productName: item.productName,
        variantName: currentVariant?.isDefault
          ? "Default"
          : currentVariant?.variantName ??
            item.variantName ??
            "Variant unavailable",
        variantIsArchived:
          currentVariant?.isArchived ?? item.variantIsArchived,
        productType: item.productType,
        productImageUrl: item.productImageUrl,
        quantity: String(item.quantity),
      };
    });
}

async function readResponsePayload(
  response: Response,
): Promise<ManualOrderResponse | ApiErrorPayload | null> {
  return (await response.json().catch(() => null)) as
    | ManualOrderResponse
    | ApiErrorPayload
    | null;
}

function responseErrorMessage(
  payload: ManualOrderResponse | ApiErrorPayload | null,
  fallback: string,
): string {
  if (payload && "error" in payload && typeof payload.error === "string") {
    return payload.error;
  }
  if (payload && "message" in payload && typeof payload.message === "string") {
    return payload.message;
  }
  return fallback;
}

export function ManualOrderEditor(props: ManualOrderEditorProps) {
  const router = useRouter();
  const initialOrder = props.mode === "edit" ? props.initialOrder : null;
  const initialOrderDate =
    props.mode === "edit" ? props.initialOrder.orderDate : props.initialOrderDate;
  const [customerName, setCustomerName] = useState(
    initialOrder?.customerName ?? "",
  );
  const [orderDate, setOrderDate] = useState(initialOrderDate);
  const [poNumber, setPoNumber] = useState(initialOrder?.poNumber ?? "");
  const [status, setStatus] = useState<ManualOrderStatus>(
    initialOrder?.status ?? "DRAFT",
  );
  const [lines, setLines] = useState<EditableOrderLine[]>(() =>
    initialLines(initialOrder, props.products),
  );
  const [productSearch, setProductSearch] = useState("");
  const [productNotice, setProductNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authorizationError, setAuthorizationError] = useState<string | null>(
    null,
  );
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const nextLineKey = useRef(0);
  const errorRef = useRef<HTMLDivElement>(null);
  const deleteOrderButtonRef = useRef<HTMLButtonElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const deferredProductSearch = useDeferredValue(productSearch);
  const isPending = pendingAction !== null;

  const normalizedProductSearch = deferredProductSearch
    .trim()
    .toLocaleLowerCase("en-US");
  const filteredProducts = useMemo(
    () =>
      props.products.filter((product) =>
        productMatchesSearch(product, normalizedProductSearch),
      ),
    [normalizedProductSearch, props.products],
  );

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  useEffect(() => {
    if (!isConfirmingDelete) return;

    cancelDeleteRef.current?.focus();
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") closeDeleteConfirmation();
    }

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [isConfirmingDelete]);

  function closeDeleteConfirmation() {
    setIsConfirmingDelete(false);
    window.requestAnimationFrame(() => deleteOrderButtonRef.current?.focus());
  }

  function addVariant(
    product: ProductMetadata,
    variant: ProductVariantMetadata,
  ) {
    nextLineKey.current += 1;
    setLines((current) => [
      ...current,
      {
        key: `new-${nextLineKey.current}-${product.productId}-${variant.variantId}`,
        productId: product.productId,
        variantId: variant.variantId,
        productName: product.productName,
        variantName: variant.isDefault ? "Default" : variant.variantName,
        variantIsArchived: false,
        productType: product.productType,
        productImageUrl: product.productImageUrl,
        quantity: "1",
      },
    ]);
    setProductNotice(
      `${product.productName} · ${variant.isDefault ? "Default" : variant.variantName} was added as a new line. Duplicate variants stay separate.`,
    );
    setError(null);
  }

  function updateQuantity(key: string, quantity: string) {
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, quantity } : line)),
    );
  }

  function removeLine(line: EditableOrderLine) {
    setLines((current) => current.filter((item) => item.key !== line.key));
    setProductNotice(
      `${line.productName} · ${line.variantName} was removed from the order.`,
    );
    setError(null);
  }

  function inputForStatus(
    nextStatus: ManualOrderStatus,
  ): ManualOrderInput | null {
    const normalizedCustomerName = customerName.trim();
    if (!normalizedCustomerName) {
      setError("Enter a customer name before saving this order.");
      return null;
    }

    if (!isValidManualOrderDate(orderDate)) {
      setError("Choose a valid order date before saving this order.");
      return null;
    }

    if (nextStatus !== "DRAFT" && lines.length === 0) {
      setError("Add at least one product before moving this order out of Draft.");
      return null;
    }

    const lineWithoutVariant = lines.find((line) => !line.variantId);
    if (lineWithoutVariant) {
      setError(
        `Choose an available variant for ${lineWithoutVariant.productName} before saving.`,
      );
      return null;
    }

    const invalidLine = lines.find((line) => {
      if (!POSITIVE_INTEGER_PATTERN.test(line.quantity)) return true;
      const quantity = Number(line.quantity);
      return !Number.isSafeInteger(quantity) || quantity <= 0;
    });
    if (invalidLine) {
      setError(
        `Enter a positive whole-number quantity for ${invalidLine.productName} · ${invalidLine.variantName}.`,
      );
      return null;
    }

    return {
      customerName: normalizedCustomerName,
      orderDate,
      poNumber: poNumber.trim() || null,
      status: nextStatus,
      items: lines.map((line) => ({
        productId: line.productId,
        variantId: line.variantId,
        quantity: Number(line.quantity),
      })),
    };
  }

  async function saveOrder(nextStatus: ManualOrderStatus, action: PendingAction) {
    if (isPending) return;
    const input = inputForStatus(nextStatus);
    if (!input) return;

    setPendingAction(action);
    setError(null);
    setProductNotice(null);

    const endpoint =
      props.mode === "create"
        ? "/api/manual-orders"
        : `/api/manual-orders/${encodeURIComponent(props.initialOrder.id)}`;
    const method = props.mode === "create" ? "POST" : "PATCH";

    try {
      const response = await fetch(endpoint, {
        method,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(input),
      });
      const payload = await readResponsePayload(response);
      if (!response.ok) {
        if (response.status === 401) {
          setAuthorizationError(
            responseErrorMessage(
              payload,
              "Your Faire connection is no longer valid. Connect Faire to continue.",
            ),
          );
          return;
        }
        throw new Error(
          responseErrorMessage(
            payload,
            props.mode === "create"
              ? "The manual order could not be created."
              : "The manual order could not be saved.",
          ),
        );
      }
      if (!payload || !("order" in payload)) {
        throw new Error(
          "The server returned an unexpected manual-order response.",
        );
      }

      router.push("/#orders");
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "The manual order could not be saved.",
      );
    } finally {
      setPendingAction(null);
    }
  }

  async function deleteOrder() {
    if (props.mode !== "edit" || isPending) return;

    setPendingAction("delete");
    setError(null);
    try {
      const response = await fetch(
        `/api/manual-orders/${encodeURIComponent(props.initialOrder.id)}`,
        {
          method: "DELETE",
          headers: { Accept: "application/json" },
        },
      );
      if (!response.ok) {
        const payload = await readResponsePayload(response);
        if (response.status === 401) {
          setAuthorizationError(
            responseErrorMessage(
              payload,
              "Your Faire connection is no longer valid. Connect Faire to continue.",
            ),
          );
          return;
        }
        throw new Error(
          responseErrorMessage(payload, "The manual order could not be deleted."),
        );
      }

      router.push("/#orders");
    } catch (caughtError) {
      setIsConfirmingDelete(false);
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "The manual order could not be deleted.",
      );
    } finally {
      setPendingAction(null);
    }
  }

  function submitOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextStatus = props.mode === "create" ? "PROCESSING" : status;
    void saveOrder(nextStatus, props.mode === "create" ? "create" : "save");
  }

  if (authorizationError) {
    return <ManualOrderAccessRequired message={authorizationError} />;
  }

  return (
    <main className="manual-order-page">
      <nav
        className="manual-order-page-nav"
        aria-label="Manual order navigation"
      >
        <Link
          aria-label="Back to orders"
          className="manual-order-brand"
          href="/#orders"
        >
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

      <form className="manual-order-editor" onSubmit={submitOrder} noValidate>
        <header className="manual-order-editor-header">
          <div className="manual-order-editor-heading">
            <span className="manual-order-kicker">Manual order</span>
            <h1>{props.mode === "create" ? "Create an order" : "Edit order"}</h1>
            <p>
              {props.mode === "create"
                ? "Add customer details and build the order from your current published Faire products."
                : `Update ${props.initialOrder.displayId}. Product additions use your current published Faire catalog.`}
            </p>
          </div>
          {props.mode === "edit" ? (
            <div
              aria-label="Manual order identifier"
              className="manual-order-identity"
            >
              <span>Order</span>
              <strong>{props.initialOrder.displayId}</strong>
            </div>
          ) : null}
        </header>

        {error ? (
          <div
            className="manual-order-error"
            ref={errorRef}
            role="alert"
            tabIndex={-1}
          >
            <strong>Check this order.</strong>
            <span>{error}</span>
          </div>
        ) : null}

        <section
          aria-labelledby="manual-order-details-heading"
          className="manual-order-section manual-order-details-section"
        >
          <div className="manual-order-section-heading">
            <span aria-hidden="true" className="manual-order-step-number">
              1
            </span>
            <div>
              <h2 id="manual-order-details-heading">Order details</h2>
              <p>
                Customer name and order date are required. A PO number is optional.
              </p>
            </div>
          </div>

          <div className="manual-order-field-grid">
            <label className="manual-order-field manual-order-customer-field">
              <span>Customer name</span>
              <input
                autoComplete="organization"
                disabled={isPending}
                onChange={(event) => setCustomerName(event.target.value)}
                required
                type="text"
                value={customerName}
              />
            </label>
            <label className="manual-order-field">
              <span>Order date</span>
              <input
                disabled={isPending}
                onChange={(event) => setOrderDate(event.target.value)}
                required
                type="date"
                value={orderDate}
              />
            </label>
            <label className="manual-order-field">
              <span>
                PO number <small>Optional</small>
              </span>
              <input
                autoComplete="off"
                disabled={isPending}
                onChange={(event) => setPoNumber(event.target.value)}
                type="text"
                value={poNumber}
              />
            </label>
            {props.mode === "edit" ? (
              <label className="manual-order-field">
                <span>Status</span>
                <select
                  disabled={isPending}
                  onChange={(event) =>
                    setStatus(event.target.value as ManualOrderStatus)
                  }
                  value={status}
                >
                  {MANUAL_ORDER_STATUSES.map((option) => (
                    <option key={option} value={option}>
                      {statusLabel(option)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        </section>

        <section
          aria-labelledby="manual-order-products-heading"
          className="manual-order-section manual-order-products-section"
        >
          <div className="manual-order-section-heading">
            <span aria-hidden="true" className="manual-order-step-number">
              2
            </span>
            <div>
              <h2 id="manual-order-products-heading">Add products</h2>
              <p>
                Search the current published catalog, then choose the exact
                variant. Every selection creates a separate order line.
              </p>
            </div>
          </div>

          <div className="manual-order-product-picker">
            <label className="manual-order-product-search">
              <span className="sr-only">Search published Faire products</span>
              <span aria-hidden="true" className="manual-order-search-icon">
                ⌕
              </span>
              <input
                autoComplete="off"
                disabled={isPending || props.products.length === 0}
                onChange={(event) => {
                  setProductSearch(event.target.value);
                  setProductNotice(null);
                }}
                placeholder="Product, variant, material, color or ID"
                type="search"
                value={productSearch}
              />
            </label>

            <div className="manual-order-product-result-summary" aria-live="polite">
              {props.products.length === 0
                ? "No published Faire products are currently available."
                : `${filteredProducts.length} ${filteredProducts.length === 1 ? "product" : "products"} found`}
            </div>

            {productNotice ? (
              <p className="manual-order-product-notice" role="status">
                {productNotice}
              </p>
            ) : null}

            {props.products.length > 0 && filteredProducts.length === 0 ? (
              <div className="manual-order-product-empty">
                <strong>
                  No products match “{deferredProductSearch.trim()}”.
                </strong>
                <button
                  className="manual-order-text-button"
                  onClick={() => setProductSearch("")}
                  type="button"
                >
                  Clear product search
                </button>
              </div>
            ) : null}

            {filteredProducts.length > 0 ? (
              <ul
                aria-label="Published product search results"
                className="manual-order-product-results"
              >
                {filteredProducts.map((product) => {
                  const activeVariants = product.variants.filter(
                    (variant) => !variant.isArchived,
                  );

                  return (
                    <li
                      className="manual-order-product-result"
                      key={product.productId}
                    >
                      <div className="manual-order-product-result-main">
                        {product.productImageUrl ? (
                          <Image
                            alt=""
                            className="manual-order-product-image"
                            height={56}
                            sizes="56px"
                            src={product.productImageUrl}
                            width={56}
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="manual-order-product-fallback"
                          >
                            {product.productName
                              .charAt(0)
                              .toLocaleUpperCase("en-US") || "P"}
                          </span>
                        )}
                        <span className="manual-order-product-copy">
                          <strong>{product.productName}</strong>
                          <span>{product.productType || "Published product"}</span>
                          <code>{product.productId}</code>
                        </span>
                      </div>
                      {activeVariants.length > 0 ? (
                        <div
                          className="manual-order-variant-actions"
                          aria-label={`Variants for ${product.productName}`}
                        >
                          {activeVariants.map((variant) => {
                            const variantName = variant.isDefault
                              ? "Default"
                              : variant.variantName;
                            return (
                              <button
                                aria-label={`Add ${product.productName}, ${variantName}, as a new order line`}
                                className="manual-order-add-product-button"
                                disabled={isPending}
                                key={variant.variantId}
                                onClick={() => addVariant(product, variant)}
                                type="button"
                              >
                                <span aria-hidden="true">＋</span>
                                <span className="manual-order-add-variant-copy">
                                  <strong>{variantName}</strong>
                                  <code>{variant.variantId}</code>
                                  {variant.needsMetadata ? (
                                    <small>Needs production metadata</small>
                                  ) : null}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="manual-order-no-variants">
                          No available variants
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        </section>

        <section
          aria-labelledby="manual-order-lines-heading"
          className="manual-order-section manual-order-lines-section"
        >
          <div className="manual-order-section-heading manual-order-lines-heading">
            <span aria-hidden="true" className="manual-order-step-number">
              3
            </span>
            <div>
              <h2 id="manual-order-lines-heading">Order lines</h2>
              <p>
                A draft may have no lines. Every other status requires at least one
                product.
              </p>
            </div>
            <span className="manual-order-line-count" aria-live="polite">
              {lines.length} {lines.length === 1 ? "line" : "lines"}
            </span>
          </div>

          {lines.length === 0 ? (
            <div className="manual-order-lines-empty">
              <span aria-hidden="true">◇</span>
              <strong>No products added yet.</strong>
              <p>
                Search the catalog above and add a product when you are ready.
              </p>
            </div>
          ) : (
            <ol className="manual-order-line-list">
              {lines.map((line, index) => {
                const quantityId = `manual-order-quantity-${index + 1}`;
                return (
                  <li className="manual-order-line" key={line.key}>
                    <span className="manual-order-line-position" aria-hidden="true">
                      {index + 1}
                    </span>
                    {line.productImageUrl ? (
                      <Image
                        alt=""
                        className="manual-order-line-image"
                        height={64}
                        sizes="64px"
                        src={line.productImageUrl}
                        width={64}
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="manual-order-line-fallback"
                      >
                        {line.productName
                          .charAt(0)
                          .toLocaleUpperCase("en-US") || "P"}
                      </span>
                    )}
                    <div className="manual-order-line-copy">
                      <strong>{line.productName}</strong>
                      <span>
                        {line.variantName}
                        {line.variantIsArchived ? " · Archived variant" : ""}
                      </span>
                      <code>
                        {line.productId} · {line.variantId}
                      </code>
                    </div>
                    <label
                      className="manual-order-quantity-field"
                      htmlFor={quantityId}
                    >
                      <span>Quantity</span>
                      <input
                        disabled={isPending}
                        id={quantityId}
                        inputMode="numeric"
                        min="1"
                        onChange={(event) =>
                          updateQuantity(line.key, event.target.value)
                        }
                        required
                        step="1"
                        type="number"
                        value={line.quantity}
                      />
                    </label>
                    <button
                      aria-label={`Remove ${line.productName}, ${line.variantName}, from this order`}
                      className="manual-order-remove-line-button"
                      disabled={isPending}
                      onClick={() => removeLine(line)}
                      type="button"
                    >
                      <span aria-hidden="true">×</span>
                      Remove
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <footer className="manual-order-editor-actions">
          {props.mode === "edit" ? (
            <button
              aria-expanded={isConfirmingDelete}
              aria-haspopup="dialog"
              className="manual-order-delete-button"
              disabled={isPending}
              onClick={() => setIsConfirmingDelete(true)}
              ref={deleteOrderButtonRef}
              type="button"
            >
              Delete order
            </button>
          ) : (
            <span className="manual-order-draft-note">
              Drafts can be saved without products.
            </span>
          )}
          <div className="manual-order-primary-actions">
            <Link
              aria-disabled={isPending}
              className="manual-order-cancel-link"
              href="/#orders"
              onClick={(event) => {
                if (isPending) event.preventDefault();
              }}
              tabIndex={isPending ? -1 : undefined}
            >
              Cancel
            </Link>
            {props.mode === "create" ? (
              <button
                className="manual-order-save-draft-button"
                disabled={isPending}
                onClick={() => void saveOrder("DRAFT", "draft")}
                type="button"
              >
                {pendingAction === "draft" ? "Saving draft…" : "Save draft"}
              </button>
            ) : null}
            <button
              className="manual-order-submit-button"
              disabled={isPending}
              type="submit"
            >
              {props.mode === "create"
                ? pendingAction === "create"
                  ? "Creating order…"
                  : "Create order"
                : pendingAction === "save"
                  ? "Saving changes…"
                  : "Save changes"}
            </button>
          </div>
        </footer>
      </form>

      {isConfirmingDelete && props.mode === "edit" ? (
        <div className="manual-order-delete-backdrop">
          <section
            aria-describedby="manual-order-delete-description"
            aria-labelledby="manual-order-delete-heading"
            aria-modal="true"
            className="manual-order-delete-dialog"
            role="alertdialog"
          >
            <span className="manual-order-kicker">Delete manual order</span>
            <h2 id="manual-order-delete-heading">
              Delete {props.initialOrder.displayId}?
            </h2>
            <p id="manual-order-delete-description">
              This permanently removes the manual order and all of its product
              lines.
            </p>
            <div className="manual-order-delete-actions">
              <button
                disabled={pendingAction === "delete"}
                onClick={closeDeleteConfirmation}
                ref={cancelDeleteRef}
                type="button"
              >
                Keep order
              </button>
              <button
                className="manual-order-confirm-delete-button"
                disabled={pendingAction === "delete"}
                onClick={() => void deleteOrder()}
                type="button"
              >
                {pendingAction === "delete" ? "Deleting order…" : "Delete order"}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </main>
  );
}

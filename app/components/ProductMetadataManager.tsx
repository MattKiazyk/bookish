"use client";

import Image from "next/image";
import {
  type ChangeEvent,
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type {
  ProductColorOption,
  ProductMetadata,
  ProductMetadataPatch,
} from "@/lib/product-meta/types";

interface ProductMetadataManagerProps {
  products: ProductMetadata[];
  applicationConfigured: boolean;
  faireConnected: boolean;
  refreshVersion: number;
  requestedProductId?: string | null;
  onProductsChange: (products: ProductMetadata[]) => void;
  onLoadStateChange?: (state: ProductMetadataLoadState) => void;
  onRequestedProductHandled?: () => void;
}

export type ProductMetadataLoadState = "idle" | "loading" | "ready" | "error";

type Notice = { tone: "success" | "error"; message: string } | null;
type PropertyChip = { key: string; label: string; disabled?: boolean };
const ADD_COLOR_VALUE = "__add_new_color__";

function normalizeProducts(products: ProductMetadata[]): ProductMetadata[] {
  return [...products].sort((left, right) =>
    left.productName.localeCompare(right.productName, undefined, {
      numeric: true,
      sensitivity: "base",
    }),
  );
}

function normalizeColors(colors: ProductColorOption[]): ProductColorOption[] {
  return [...colors].sort((left, right) =>
    left.name.localeCompare(right.name, undefined, { sensitivity: "base" }),
  );
}

interface QuickColorSelectProps {
  colors: ProductColorOption[];
  label: string;
  name: "standColor" | "backingColor" | "wordsColor";
  value: string | null;
  onColorAdded: (color: ProductColorOption) => void;
}

function QuickColorSelect({
  colors,
  label,
  name,
  value,
  onColorAdded,
}: QuickColorSelectProps) {
  const [selection, setSelection] = useState(value ?? "");
  const [isAdding, setIsAdding] = useState(false);
  const [newColor, setNewColor] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selectId = `product-${name}-select`;
  const inputId = `product-${name}-new`;

  useEffect(() => {
    if (isAdding) inputRef.current?.focus();
  }, [isAdding]);

  async function addColor() {
    const normalizedName = newColor.trim();
    if (!normalizedName || isSaving) return;

    const existing = colors.find(
      (color) =>
        color.name.toLocaleLowerCase("en-US") ===
        normalizedName.toLocaleLowerCase("en-US"),
    );
    if (existing) {
      setSelection(existing.name);
      setNewColor("");
      setIsAdding(false);
      setError(null);
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/products/config", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: normalizedName }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { color?: ProductColorOption; error?: string; message?: string }
        | null;
      if (!response.ok || !payload?.color) {
        throw new Error(
          payload?.error || payload?.message || "The color could not be added.",
        );
      }

      onColorAdded(payload.color);
      setSelection(payload.color.name);
      setNewColor("");
      setIsAdding(false);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "The color could not be added.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="component-color-control">
      <label className="component-color-label" htmlFor={selectId}>
        <span aria-hidden="true" className="component-color-mark">
          {label.charAt(0)}
        </span>
        {label}
      </label>
      <span className="component-color-select">
        <select
          id={selectId}
          name={name}
          value={selection}
          onChange={(event) => {
            if (event.target.value === ADD_COLOR_VALUE) {
              setIsAdding(true);
              setError(null);
              return;
            }
            setSelection(event.target.value);
            setIsAdding(false);
            setError(null);
          }}
        >
          <option value="">None</option>
          {colors.map((color) => (
            <option key={color.id} value={color.name}>
              {color.name}
            </option>
          ))}
          <option value={ADD_COLOR_VALUE}>＋ Add a new color…</option>
        </select>
        <span aria-hidden="true" className="component-color-chevron">
          ⌄
        </span>
      </span>
      {isAdding && (
        <span className="quick-color-add">
          <label className="sr-only" htmlFor={inputId}>
            New {label.toLocaleLowerCase("en-US")}
          </label>
          <input
            id={inputId}
            maxLength={64}
            placeholder="Color name"
            ref={inputRef}
            type="text"
            value={newColor}
            onChange={(event) => setNewColor(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void addColor();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                setIsAdding(false);
                setError(null);
              }
            }}
          />
          <span className="quick-color-actions">
            <button
              type="button"
              onClick={() => {
                setIsAdding(false);
                setError(null);
              }}
              disabled={isSaving}
            >
              Cancel
            </button>
            <button
              className="quick-color-save"
              type="button"
              onClick={() => void addColor()}
              disabled={!newColor.trim() || isSaving}
            >
              {isSaving ? "Adding…" : "Add"}
            </button>
          </span>
          {error && (
            <span className="quick-color-error" role="alert">
              {error}
            </span>
          )}
        </span>
      )}
    </div>
  );
}

function productMatchesSearch(
  product: ProductMetadata,
  query: string,
): boolean {
  if (!query) return true;

  return [
    product.productId,
    product.productName,
    product.productStatus,
    product.productType,
    product.subtype,
    product.material,
    product.standColor,
    product.backingColor,
    product.wordsColor,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes(query);
}

function optionalString(value: FormDataEntryValue | null): string | null {
  const normalized = String(value ?? "").trim();
  return normalized || null;
}

function sourceValueLabel(value: string | null): string | null {
  if (!value) return null;
  if (!/^[A-Z0-9_]+$/.test(value)) return value;
  return value
    .toLowerCase()
    .split("_")
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function propertySummary(product: ProductMetadata): PropertyChip[] {
  const properties: PropertyChip[] = [];
  if (product.subtype) {
    properties.push({ key: "subtype", label: `Subtype · ${product.subtype}` });
  }
  if (product.hasStand && !product.standColor) {
    properties.push({ key: "stand", label: "Stand" });
  }
  if (product.hasSticker) properties.push({ key: "sticker", label: "Sticker" });
  if (product.hasBacking && !product.backingColor) {
    properties.push({ key: "backing", label: "Backing" });
  }
  if (product.standColor) {
    properties.push({ key: "stand-color", label: `Stand · ${product.standColor}` });
  }
  if (product.backingColor) {
    properties.push({
      key: "backing-color",
      label: `Backing · ${product.backingColor}`,
    });
  }
  if (product.wordsColor) {
    properties.push({ key: "words-color", label: `Words · ${product.wordsColor}` });
  }
  return properties;
}

export function ProductMetadataManager({
  products,
  applicationConfigured,
  faireConnected,
  refreshVersion,
  requestedProductId,
  onProductsChange,
  onLoadStateChange,
  onRequestedProductHandled,
}: ProductMetadataManagerProps) {
  const [search, setSearch] = useState("");
  const [isLoading, setIsLoading] = useState(faireConnected);
  const [isSaving, setIsSaving] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncSummary, setSyncSummary] = useState<{
    synced: number;
    pageCount: number;
  } | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [colors, setColors] = useState<ProductColorOption[]>([]);
  const [editing, setEditing] = useState<ProductMetadata | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const activeLoadRef = useRef<AbortController | null>(null);
  const loadRequestIdRef = useRef(0);

  const cancelProductLoad = useCallback(() => {
    loadRequestIdRef.current += 1;
    activeLoadRef.current?.abort();
    activeLoadRef.current = null;
  }, []);

  const loadProductsFromFaire = useCallback(
    async (showLoading: boolean, showNotice: boolean): Promise<boolean> => {
      if (!faireConnected) {
        onLoadStateChange?.("idle");
        return false;
      }

      const requestId = loadRequestIdRef.current + 1;
      loadRequestIdRef.current = requestId;
      activeLoadRef.current?.abort();
      const controller = new AbortController();
      activeLoadRef.current = controller;

      if (showLoading) setIsLoading(true);
      setIsSyncing(true);
      setSyncError(null);
      if (showNotice) setNotice(null);
      onLoadStateChange?.("loading");

      try {
        const response = await fetch("/api/products/meta/sync", {
          method: "POST",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        const payload = (await response.json().catch(() => null)) as
          | {
              products?: ProductMetadata[];
              colors?: ProductColorOption[];
              synced?: number;
              pageCount?: number;
              error?: string;
              message?: string;
            }
          | null;

        if (!response.ok || !payload || !Array.isArray(payload.products)) {
          throw new Error(
            payload?.error ||
              payload?.message ||
              "Faire products could not be loaded.",
          );
        }

        if (controller.signal.aborted || loadRequestIdRef.current !== requestId) {
          return false;
        }

        onProductsChange(normalizeProducts(payload.products));
        if (Array.isArray(payload.colors)) {
          setColors(normalizeColors(payload.colors));
        }
        setSyncSummary({
          synced: payload.synced ?? payload.products.length,
          pageCount: payload.pageCount ?? 1,
        });
        onLoadStateChange?.("ready");
        if (showNotice) {
          setNotice({
            tone: "success",
            message: `${payload.synced ?? payload.products.length} Faire products were refreshed. Your custom metadata was preserved.`,
          });
        }
        return true;
      } catch (caughtError) {
        if (controller.signal.aborted || loadRequestIdRef.current !== requestId) {
          return false;
        }

        const message =
          caughtError instanceof Error
            ? caughtError.message
            : "Faire products could not be loaded.";
        onProductsChange([]);
        setColors([]);
        setEditing(null);
        setSyncSummary(null);
        setSyncError(message);
        setNotice({ tone: "error", message });
        onRequestedProductHandled?.();
        onLoadStateChange?.("error");
        return false;
      } finally {
        if (loadRequestIdRef.current === requestId) {
          activeLoadRef.current = null;
          setIsLoading(false);
          setIsSyncing(false);
        }
      }
    },
    [
      faireConnected,
      onLoadStateChange,
      onProductsChange,
      onRequestedProductHandled,
    ],
  );

  useEffect(() => {
    if (!faireConnected) {
      cancelProductLoad();
      const resetTimer = window.setTimeout(() => {
        onProductsChange([]);
        setSearch("");
        setColors([]);
        setEditing(null);
        setNotice(null);
        setIsLoading(false);
        setIsSyncing(false);
        setSyncSummary(null);
        setSyncError(null);
        onRequestedProductHandled?.();
        onLoadStateChange?.("idle");
      }, 0);
      return () => window.clearTimeout(resetTimer);
    }

    const loadTimer = window.setTimeout(() => {
      void loadProductsFromFaire(true, false);
    }, 0);
    return () => {
      window.clearTimeout(loadTimer);
      cancelProductLoad();
    };
  }, [
    cancelProductLoad,
    faireConnected,
    loadProductsFromFaire,
    onLoadStateChange,
    onProductsChange,
    onRequestedProductHandled,
    refreshVersion,
  ]);

  const closeEditor = useCallback(() => {
    setEditing(null);
    onRequestedProductHandled?.();
  }, [onRequestedProductHandled]);

  const handleColorAdded = useCallback((color: ProductColorOption) => {
    setColors((current) =>
      normalizeColors([
        ...current.filter(
          (item) =>
            item.id !== color.id &&
            item.name.toLocaleLowerCase("en-US") !==
              color.name.toLocaleLowerCase("en-US"),
        ),
        color,
      ]),
    );
  }, []);

  useEffect(() => {
    if (!editing && !requestedProductId) return;

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") closeEditor();
    }

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [closeEditor, editing, requestedProductId]);

  const filteredProducts = useMemo(() => {
    const normalizedQuery = search.trim().toLowerCase();
    return products.filter((product) => productMatchesSearch(product, normalizedQuery));
  }, [products, search]);
  const requestedProduct = requestedProductId
    ? products.find((product) => product.productId === requestedProductId) ?? null
    : null;
  const editingProduct = requestedProduct ?? (editing
    ? products.find((product) => product.productId === editing.productId) ?? editing
    : null);

  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingProduct || isSaving) return;

    const form = new FormData(event.currentTarget);
    const nextProduct: ProductMetadata = {
      ...editingProduct,
      material: optionalString(form.get("material")),
      subtype: optionalString(form.get("subtype")),
      hasStand: form.get("hasStand") === "on",
      hasSticker: form.get("hasSticker") === "on",
      hasBacking: form.get("hasBacking") === "on",
      standColor: optionalString(form.get("standColor")),
      backingColor: optionalString(form.get("backingColor")),
      wordsColor: optionalString(form.get("wordsColor")),
    };
    const patch: ProductMetadataPatch = {
      productId: nextProduct.productId,
      material: nextProduct.material,
      subtype: nextProduct.subtype,
      hasStand: nextProduct.hasStand,
      hasSticker: nextProduct.hasSticker,
      hasBacking: nextProduct.hasBacking,
      standColor: nextProduct.standColor,
      backingColor: nextProduct.backingColor,
      wordsColor: nextProduct.wordsColor,
    };

    setIsSaving(true);
    setNotice(null);

    try {
      const response = await fetch("/api/products/meta", {
        method: "PATCH",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(patch),
      });
      const payload = (await response.json().catch(() => null)) as
        | { product?: ProductMetadata; error?: string; message?: string }
        | null;

      if (!response.ok) {
        throw new Error(
          payload?.error || payload?.message || "This product could not be saved.",
        );
      }

      const savedProduct = payload?.product ?? {
        ...nextProduct,
        updatedAt: new Date().toISOString(),
      };
      onProductsChange(
        normalizeProducts(
          products.map((product) =>
            product.productId === savedProduct.productId ? savedProduct : product,
          ),
        ),
      );
      closeEditor();
      setNotice({
        tone: "success",
        message: `Custom production metadata for ${savedProduct.productName} was saved.`,
      });
    } catch (caughtError) {
      setNotice({
        tone: "error",
        message:
          caughtError instanceof Error
            ? caughtError.message
            : "This product could not be saved.",
      });
    } finally {
      setIsSaving(false);
    }
  }

  async function importProducts(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file || !faireConnected || isImporting || isSyncing) return;

    setIsImporting(true);
    setNotice(null);

    try {
      const contents = await file.text();
      const parsed = JSON.parse(contents) as unknown;
      const response = await fetch("/api/products/meta/import", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(parsed),
      });
      const payload = (await response.json().catch(() => null)) as
        | {
            imported?: number;
            updated?: number;
            count?: number;
            error?: string;
            message?: string;
          }
        | null;

      if (!response.ok) {
        throw new Error(
          payload?.error ||
            payload?.message ||
            "The custom product metadata could not be imported.",
        );
      }

      const productsReloaded = await loadProductsFromFaire(false, false);
      if (!productsReloaded) return;
      const affected =
        typeof payload?.count === "number"
          ? payload.count
          : (payload?.imported ?? 0) + (payload?.updated ?? 0);
      setNotice({
        tone: "success",
        message: affected
          ? `${affected} custom metadata ${affected === 1 ? "record" : "records"} imported.`
          : "Custom product metadata imported successfully.",
      });
    } catch (caughtError) {
      setNotice({
        tone: "error",
        message:
          caughtError instanceof SyntaxError
            ? "That file is not valid JSON. Export custom metadata from BookishBirdCo and try again."
            : caughtError instanceof Error
              ? caughtError.message
              : "The custom product metadata could not be imported.",
      });
    } finally {
      setIsImporting(false);
      if (importInputRef.current) importInputRef.current.value = "";
    }
  }

  if (!faireConnected) {
    return (
      <section className="product-data-section" aria-labelledby="product-data-heading">
        <div className="product-data-intro">
          <div>
            <span className="section-kicker">Faire authorization required</span>
            <h2 id="product-data-heading">Faire products</h2>
            <p>
              The product catalog is loaded live from Faire only after authorization. The
              database contributes only custom production metadata matched by product ID.
            </p>
          </div>
        </div>

        <div className="product-data-card">
          <div className="product-data-empty">
            <span aria-hidden="true">◇</span>
            <h3>Connect Faire to load products.</h3>
            <p>
              Authorize read access to use your current Faire catalog and match custom
              production metadata by product ID.
            </p>
            {applicationConfigured ? (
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
      </section>
    );
  }

  return (
    <section className="product-data-section" aria-labelledby="product-data-heading">
      <div className="product-data-intro">
        <div>
          <span className="section-kicker">Your production details</span>
          <h2 id="product-data-heading">Faire products</h2>
          <p>
            Products are loaded live from Faire. The database contributes only your custom
            production metadata and matches it to the Faire catalog by product ID.
          </p>
        </div>
        <div className="product-data-actions">
          <button
            className={`outline-button ${isSyncing ? "busy" : ""}`}
            type="button"
            onClick={() => void loadProductsFromFaire(false, true)}
            disabled={isSyncing}
          >
            {isSyncing ? "Refreshing…" : "Refresh Faire"}
            <span aria-hidden="true">↻</span>
          </button>
          <a
            className="outline-button"
            href="/api/products/meta/export"
            download
            aria-disabled={products.length === 0}
          >
            Export metadata <span aria-hidden="true">↓</span>
          </a>
          <label className={`outline-button import-button ${isImporting ? "busy" : ""}`}>
            {isImporting ? "Importing…" : "Import metadata"}
            <span aria-hidden="true">↑</span>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              onChange={importProducts}
              disabled={isImporting || isSyncing}
            />
          </label>
        </div>
      </div>

      <div className="product-data-card">
        <div className="product-data-toolbar">
          <div className="product-count">
            <strong>{isLoading ? "—" : products.length}</strong>
            <span>{products.length === 1 ? "Faire product" : "Faire products"}</span>
          </div>
          <label className="search-field product-search">
            <span className="sr-only">Search Faire products and custom metadata</span>
            <span aria-hidden="true">⌕</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name, type, color, material or product ID"
            />
          </label>
        </div>

        {notice && (
          <div className={`product-notice ${notice.tone}`} role="status">
            <span aria-hidden="true">{notice.tone === "success" ? "✓" : "!"}</span>
            <p>{notice.message}</p>
            <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss message">
              ×
            </button>
          </div>
        )}

        {isLoading ? (
          <div className="product-loading" aria-live="polite">
            <span className="button-spinner dark" aria-hidden="true" />
            Loading products from Faire…
          </div>
        ) : products.length === 0 ? (
          <div className="product-data-empty">
            <span aria-hidden="true">◇</span>
            <h3>No Faire products found.</h3>
            <p>Faire did not return any products for this authorized account.</p>
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="product-data-empty compact">
            <h3>No products match “{search}”.</h3>
            <button className="text-button" type="button" onClick={() => setSearch("")}>
              Clear search
            </button>
          </div>
        ) : (
          <div className="product-table-wrap">
            <table className="product-table">
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col">Type</th>
                  <th scope="col">Material</th>
                  <th scope="col">Properties</th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.map((product) => {
                  const properties = propertySummary(product);
                  const openEditor = () => {
                    setNotice(null);
                    setEditing(product);
                  };
                  return (
                    <tr
                      key={product.productId}
                      className="product-table-row"
                    >
                      <td className="product-name-cell" data-label="Product">
                        <button
                          className="product-row-trigger"
                          type="button"
                          onClick={openEditor}
                          aria-haspopup="dialog"
                          aria-controls="product-editor"
                          aria-label={`Edit metadata for ${product.productName}`}
                        />
                        <div className="product-name-main">
                          {product.productImageUrl ? (
                            <Image
                              alt=""
                              className="product-list-image"
                              height={52}
                              sizes="52px"
                              src={product.productImageUrl}
                              width={52}
                            />
                          ) : (
                            <span className="product-list-image-fallback" aria-hidden="true">
                              {product.productName.charAt(0).toUpperCase() || "P"}
                            </span>
                          )}
                          <span className="product-name-text">
                            <strong>{product.productName}</strong>
                            <code>{product.productId}</code>
                          </span>
                          <span className="product-row-arrow" aria-hidden="true">
                            →
                          </span>
                        </div>
                      </td>
                      <td data-label="Type">
                        {product.productType || <span className="muted-value">—</span>}
                      </td>
                      <td data-label="Material">
                        {product.material || <span className="muted-value">—</span>}
                      </td>
                      <td className="product-properties-cell" data-label="Properties">
                        <div className="property-chip-row">
                          {properties.length ? (
                            properties.map((property) => (
                              <span
                                className={property.disabled ? "disabled-chip" : undefined}
                                key={property.key}
                              >
                                {property.label}
                              </span>
                            ))
                          ) : (
                            <span className="quiet-chip">No special properties</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!isLoading && products.length > 0 && (
          <div className="product-table-footer" aria-live="polite">
            Showing {filteredProducts.length} of {products.length} products
            <span>
              {isSyncing
                ? "Refreshing the Faire product catalog…"
                : syncSummary
                  ? `${syncSummary.synced} Faire products · ${syncSummary.pageCount} ${syncSummary.pageCount === 1 ? "page" : "pages"}`
                  : syncError
                    ? "Reconnect Faire to refresh product details."
                    : faireConnected
                      ? "Faire is the read-only product source."
                      : "Connect Faire to refresh product details."}
            </span>
          </div>
        )}
      </div>

      {editingProduct && createPortal(
        <div className="product-editor-backdrop">
          <div
            id="product-editor"
            className="product-editor"
            role="dialog"
            aria-modal="true"
            aria-labelledby="product-editor-heading"
          >
            <div className="product-editor-heading">
              <div>
                <span className="section-kicker">BookishBirdCo production details</span>
                <h2 id="product-editor-heading">Edit metadata</h2>
                <p id="product-editor-description">
                  Update the extra details used when this product appears in an order.
                </p>
              </div>
              <button
                type="button"
                onClick={closeEditor}
                disabled={isSaving}
                aria-label="Close product editor"
              >
                ×
              </button>
            </div>

            <div
              className="faire-product-summary"
              aria-labelledby="faire-product-summary-heading"
            >
              <div className="faire-product-summary-heading">
                <h3 id="faire-product-summary-heading">From Faire</h3>
                <span>Read only</span>
              </div>
              <dl className="faire-product-title">
                <div className="faire-summary-product">
                  <dt>Product</dt>
                  <dd>{editingProduct.productName}</dd>
                </div>
              </dl>
              <div
                className={`faire-product-summary-body ${editingProduct.productImageUrl ? "" : "without-image"}`}
              >
                {editingProduct.productImageUrl && (
                  <div className="faire-product-image-frame">
                    <Image
                      alt={`${editingProduct.productName} from Faire`}
                      className="faire-product-image"
                      fill
                      loading="eager"
                      sizes="(max-width: 620px) 45vw, 220px"
                      src={editingProduct.productImageUrl}
                    />
                  </div>
                )}
                <dl className="faire-product-details">
                <div>
                  <dt>Status</dt>
                  <dd>
                    {sourceValueLabel(editingProduct.productStatus) || (
                      <span className="muted-value">—</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Type</dt>
                  <dd>
                    {editingProduct.productType || <span className="muted-value">—</span>}
                  </dd>
                </div>
                <div className="faire-summary-id">
                  <dt>Product ID</dt>
                  <dd><code>{editingProduct.productId}</code></dd>
                </div>
                </dl>
              </div>
            </div>

            <form onSubmit={saveProduct} aria-describedby="product-editor-description">
              <div className="product-form-grid">
                <label>
                  <span>Material</span>
                  <input name="material" defaultValue={editingProduct.material ?? ""} />
                </label>
                <label>
                  <span>Subtype</span>
                  <input name="subtype" defaultValue={editingProduct.subtype ?? ""} />
                </label>
              </div>

              <fieldset className="property-fieldset">
                <legend>Available properties</legend>
                <label>
                  <input
                    name="hasStand"
                    type="checkbox"
                    defaultChecked={editingProduct.hasStand}
                  />
                  <span>Stand</span>
                </label>
                <label>
                  <input
                    name="hasSticker"
                    type="checkbox"
                    defaultChecked={editingProduct.hasSticker}
                  />
                  <span>Sticker</span>
                </label>
                <label>
                  <input
                    name="hasBacking"
                    type="checkbox"
                    defaultChecked={editingProduct.hasBacking}
                  />
                  <span>Backing</span>
                </label>
              </fieldset>

              <fieldset className="component-color-fieldset">
                <legend>Order component colors</legend>
                <p>
                  A selected color adds the ordered quantity to that component’s order
                  total. Add more colors in Config.
                </p>
                <div className="product-form-grid component-color-grid">
                  {(
                    [
                      ["standColor", "Stand color", editingProduct.standColor],
                      ["backingColor", "Backing color", editingProduct.backingColor],
                      ["wordsColor", "Words color", editingProduct.wordsColor],
                    ] as const
                  ).map(([name, label, value]) => (
                    <QuickColorSelect
                      colors={colors}
                      key={name}
                      label={label}
                      name={name}
                      value={value}
                      onColorAdded={handleColorAdded}
                    />
                  ))}
                </div>
              </fieldset>

              <div className="configured-limits">
                <div className="configured-limits-heading">
                  <div>
                    <strong>Configured limits</strong>
                    <span>Managed in Config</span>
                  </div>
                  <p>Matched by type or subtype and material.</p>
                </div>
                <div className="product-form-grid number-grid">
                <label>
                  <span>Max stand</span>
                  <input
                    type="number"
                    value={editingProduct.maxStand ?? ""}
                    placeholder="Disabled"
                    readOnly={editingProduct.maxStand !== null}
                    disabled={editingProduct.maxStand === null}
                    aria-label="Configured maximum stand"
                  />
                </label>
                <label>
                  <span>Max backing</span>
                  <input
                    type="number"
                    value={editingProduct.maxBacking ?? ""}
                    placeholder="Disabled"
                    readOnly={editingProduct.maxBacking !== null}
                    disabled={editingProduct.maxBacking === null}
                    aria-label="Configured maximum backing"
                  />
                </label>
                <label>
                  <span>Max words</span>
                  <input
                    type="number"
                    value={editingProduct.maxWords ?? ""}
                    placeholder="Disabled"
                    readOnly={editingProduct.maxWords !== null}
                    disabled={editingProduct.maxWords === null}
                    aria-label="Configured maximum words"
                  />
                </label>
                </div>
              </div>

              <p className="editor-note">
                Material, subtype, available properties, and component colors are saved
                here. Faire details stay unchanged, and shared lists and limits are managed
                in Config.
              </p>
              <div className="product-editor-actions">
                <button
                  className="text-button"
                  type="button"
                  onClick={closeEditor}
                  disabled={isSaving}
                >
                  Cancel
                </button>
                <button className="secondary-button" type="submit" disabled={isSaving}>
                  {isSaving ? "Saving…" : "Save metadata"}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}

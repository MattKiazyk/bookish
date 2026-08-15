"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import type {
  ProductColorOption,
  ProductPropertyConfig,
} from "@/lib/product-meta/types";

interface PropertyConfigManagerProps {
  active: boolean;
  applicationConfigured: boolean;
  faireConnected: boolean;
  onConfigSaved: () => void;
}

type Notice = { tone: "success" | "error"; message: string } | null;

function normalizeConfigs(configs: ProductPropertyConfig[]): ProductPropertyConfig[] {
  return [...configs].sort((left, right) => {
    const leftSelector = left.subtype ?? left.productType ?? "";
    const rightSelector = right.subtype ?? right.productType ?? "";
    return (
      leftSelector.localeCompare(rightSelector, undefined, {
        numeric: true,
        sensitivity: "base",
      }) ||
      left.material.localeCompare(right.material, undefined, {
        numeric: true,
        sensitivity: "base",
      })
    );
  });
}

function nullableNumber(value: FormDataEntryValue | null): number | null {
  const normalized = String(value ?? "").trim();
  if (!normalized) return null;

  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function selectorFor(config: ProductPropertyConfig): {
  label: "Subtype" | "Type";
  value: string;
} {
  if (config.subtype) return { label: "Subtype", value: config.subtype };
  return { label: "Type", value: config.productType ?? "Not set" };
}

export function PropertyConfigManager({
  active,
  applicationConfigured,
  faireConnected,
  onConfigSaved,
}: PropertyConfigManagerProps) {
  const [configs, setConfigs] = useState<ProductPropertyConfig[]>([]);
  const [colors, setColors] = useState<ProductColorOption[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [isAddingColor, setIsAddingColor] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const loadConfigs = useCallback(async () => {
    if (!faireConnected) return;

    setIsLoading(true);
    setNotice(null);

    try {
      const response = await fetch("/api/products/config", {
        headers: { Accept: "application/json" },
      });
      const payload = (await response.json().catch(() => null)) as
        | {
            configs?: ProductPropertyConfig[];
            colors?: ProductColorOption[];
            error?: string;
            message?: string;
          }
        | null;

      if (!response.ok || !payload || !Array.isArray(payload.configs)) {
        throw new Error(
          payload?.error ||
            payload?.message ||
            "Property configuration could not be loaded.",
        );
      }

      setConfigs(normalizeConfigs(payload.configs));
      setColors(
        [...(payload.colors ?? [])].sort((left, right) =>
          left.name.localeCompare(right.name, undefined, { sensitivity: "base" }),
        ),
      );
    } catch (caughtError) {
      setConfigs([]);
      setColors([]);
      setNotice({
        tone: "error",
        message:
          caughtError instanceof Error
            ? caughtError.message
            : "Property configuration could not be loaded.",
      });
    } finally {
      setIsLoading(false);
    }
  }, [faireConnected]);

  useEffect(() => {
    if (!faireConnected) {
      const resetTimer = window.setTimeout(() => {
        setConfigs([]);
        setColors([]);
        setIsLoading(false);
        setSavingId(null);
        setIsAddingColor(false);
        setNotice(null);
      }, 0);
      return () => window.clearTimeout(resetTimer);
    }

    if (!active) return;

    const loadTimer = window.setTimeout(() => {
      void loadConfigs();
    }, 0);
    return () => window.clearTimeout(loadTimer);
  }, [active, faireConnected, loadConfigs]);

  async function saveConfig(
    event: FormEvent<HTMLFormElement>,
    config: ProductPropertyConfig,
  ) {
    event.preventDefault();
    if (!faireConnected || savingId) return;

    const form = new FormData(event.currentTarget);
    const update = {
      id: config.id,
      maxStand: nullableNumber(form.get("maxStand")),
      maxBacking: nullableNumber(form.get("maxBacking")),
      maxWords: nullableNumber(form.get("maxWords")),
    };

    setSavingId(config.id);
    setNotice(null);

    try {
      const response = await fetch("/api/products/config", {
        method: "PATCH",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(update),
      });
      const payload = (await response.json().catch(() => null)) as
        | {
            config?: ProductPropertyConfig;
            error?: string;
            message?: string;
          }
        | null;

      if (!response.ok || !payload?.config) {
        if (response.status === 401 || response.status === 403) {
          setConfigs([]);
          setColors([]);
        }
        throw new Error(
          payload?.error || payload?.message || "This property rule could not be saved.",
        );
      }

      const savedConfig = payload.config;
      setConfigs((current) =>
        normalizeConfigs(
          current.map((item) => (item.id === savedConfig.id ? savedConfig : item)),
        ),
      );
      setNotice({
        tone: "success",
        message: `${selectorFor(savedConfig).value} · ${savedConfig.material} limits were saved and applied to matching products.`,
      });
      onConfigSaved();
    } catch (caughtError) {
      setNotice({
        tone: "error",
        message:
          caughtError instanceof Error
            ? caughtError.message
            : "This property rule could not be saved.",
      });
    } finally {
      setSavingId(null);
    }
  }

  async function addColor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!faireConnected || isAddingColor) return;

    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("colorName") ?? "").trim();
    if (!name) return;

    setIsAddingColor(true);
    setNotice(null);
    try {
      const response = await fetch("/api/products/config", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { color?: ProductColorOption; error?: string; message?: string }
        | null;
      if (!response.ok || !payload?.color) {
        if (response.status === 401 || response.status === 403) {
          setConfigs([]);
          setColors([]);
        }
        throw new Error(
          payload?.error || payload?.message || "The color could not be added.",
        );
      }

      setColors((current) =>
        [...current, payload.color as ProductColorOption].sort((left, right) =>
          left.name.localeCompare(right.name, undefined, { sensitivity: "base" }),
        ),
      );
      form.reset();
      setNotice({
        tone: "success",
        message: `${payload.color.name} was added to the product color list.`,
      });
      onConfigSaved();
    } catch (caughtError) {
      setNotice({
        tone: "error",
        message:
          caughtError instanceof Error
            ? caughtError.message
            : "The color could not be added.",
      });
    } finally {
      setIsAddingColor(false);
    }
  }

  if (!faireConnected) {
    return (
      <section className="config-section" aria-labelledby="config-heading">
        <div className="product-data-intro config-intro">
          <div>
            <span className="section-kicker">Faire authorization required</span>
            <h2 id="config-heading">Property configuration</h2>
            <p>
              Configuration is available only after Faire authorization. No saved
              rules or colors are loaded before the connection is established.
            </p>
          </div>
        </div>

        <div className="config-card">
          <div className="product-data-empty">
            <span aria-hidden="true">◇</span>
            <h3>Connect Faire to manage configuration.</h3>
            <p>
              Authorize Faire before viewing or updating production rules and colors.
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
    <section className="config-section" aria-labelledby="config-heading">
      <div className="product-data-intro config-intro">
        <div>
          <span className="section-kicker">Shared production rules</span>
          <h2 id="config-heading">Property configuration</h2>
          <p>
            Manage the shared component colors and set limits once for each spreadsheet
            property combination.
          </p>
        </div>
      </div>

      <div className="config-card">
        <div className="config-card-heading">
          <div>
            <strong>{isLoading ? "—" : configs.length}</strong>
            <span>{configs.length === 1 ? "property rule" : "property rules"}</span>
          </div>
          <p>Empty limits are disabled on matching products.</p>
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

        <div className="config-color-section">
          <div className="config-color-heading">
            <div>
              <span className="config-match-label">Product metadata</span>
              <h3>Component colors</h3>
            </div>
            <p>Available for Stand, Backing, and Words on every product.</p>
          </div>
          <div className="config-color-list" aria-label="Configured colors">
            {colors.map((color) => (
              <span key={color.id}>{color.name}</span>
            ))}
          </div>
          <form className="config-color-form" onSubmit={addColor}>
            <label>
              <span>New color</span>
              <input
                name="colorName"
                maxLength={64}
                placeholder="e.g. Blue"
                required
              />
            </label>
            <button
              className="secondary-button config-save-button"
              type="submit"
              disabled={isAddingColor}
            >
              {isAddingColor ? "Adding…" : "Add color"}
            </button>
          </form>
        </div>

        {isLoading ? (
          <div className="product-loading" aria-live="polite">
            <span className="button-spinner dark" aria-hidden="true" />
            Loading property configuration…
          </div>
        ) : configs.length === 0 ? (
          <div className="product-data-empty compact">
            <span aria-hidden="true">◇</span>
            <h3>No property rules yet.</h3>
            <p>The rules seeded from the spreadsheet will appear here.</p>
            <button className="text-button" type="button" onClick={() => void loadConfigs()}>
              Try again
            </button>
          </div>
        ) : (
          <div className="config-rule-list">
            {configs.map((config) => {
              const selector = selectorFor(config);
              const isSaving = savingId === config.id;

              return (
                <article className="config-rule" key={config.id}>
                  <div className="config-rule-match" aria-label="Fixed product match">
                    <span className="config-match-label">{selector.label}</span>
                    <strong>{selector.value}</strong>
                    <span className="config-match-plus" aria-hidden="true">+</span>
                    <span className="config-match-label">Material</span>
                    <strong>{config.material}</strong>
                  </div>

                  <form onSubmit={(event) => void saveConfig(event, config)}>
                    <div className="config-limit-grid">
                      <label>
                        <span>Max stand</span>
                        <input
                          name="maxStand"
                          type="number"
                          min="0"
                          step="1"
                          defaultValue={config.maxStand ?? ""}
                          placeholder="Disabled"
                        />
                      </label>
                      <label>
                        <span>Max backing</span>
                        <input
                          name="maxBacking"
                          type="number"
                          min="0"
                          step="1"
                          defaultValue={config.maxBacking ?? ""}
                          placeholder="Disabled"
                        />
                      </label>
                      <label>
                        <span>Max words</span>
                        <input
                          name="maxWords"
                          type="number"
                          min="0"
                          step="1"
                          defaultValue={config.maxWords ?? ""}
                          placeholder="Disabled"
                        />
                      </label>
                    </div>
                    <div className="config-rule-actions">
                      <span>Clear a value to disable it.</span>
                      <button
                        className="secondary-button config-save-button"
                        type="submit"
                        disabled={Boolean(savingId)}
                      >
                        {isSaving ? "Saving…" : "Save limits"}
                      </button>
                    </div>
                  </form>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

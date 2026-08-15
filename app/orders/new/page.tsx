import type { Metadata } from "next";
import { headers } from "next/headers";
import { ManualOrderAccessRequired } from "@/app/components/ManualOrderAccessRequired";
import { ManualOrderEditor } from "@/app/components/ManualOrderEditor";
import { FaireImportError } from "@/lib/faire/client";
import { loadCurrentFaireOAuthProductCatalog } from "@/lib/product-meta/catalog";
import type { ProductMetadata } from "@/lib/product-meta/types";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "New manual order · BookishBirdCo",
  description: "Create a manual BookishBirdCo order from published Faire products.",
};

function requestUrl(
  path: string,
  requestHeaders: Awaited<ReturnType<typeof headers>>,
): URL {
  const forwardedHost = requestHeaders.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || requestHeaders.get("host") || "localhost:3000";
  const forwardedProtocol = requestHeaders
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const protocol =
    forwardedProtocol === "https" || forwardedProtocol === "http"
      ? forwardedProtocol
      : host.startsWith("localhost") || host.startsWith("127.0.0.1")
        ? "http"
        : "https";

  try {
    return new URL(path, `${protocol}://${host}`);
  } catch {
    return new URL(path, "http://localhost:3000");
  }
}

function isPublished(product: ProductMetadata): boolean {
  return product.productStatus?.trim().toLocaleLowerCase("en-US") === "published";
}

function publishedProducts(products: ProductMetadata[]): ProductMetadata[] {
  return products
    .filter(isPublished)
    .sort((left, right) =>
      left.productName.localeCompare(right.productName, undefined, {
        numeric: true,
        sensitivity: "base",
      }),
    );
}

function todayInEdmonton(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "America/Edmonton",
    year: "numeric",
  }).formatToParts(new Date());
  const valueFor = (type: Intl.DateTimeFormatPartTypes): string => {
    const value = parts.find((part) => part.type === type)?.value;
    if (!value) throw new Error(`The ${type} date part could not be determined.`);
    return value;
  };
  return `${valueFor("year")}-${valueFor("month")}-${valueFor("day")}`;
}

export default async function NewManualOrderPage() {
  const requestHeaders = await headers();
  const request = new Request(requestUrl("/orders/new", requestHeaders), {
    headers: requestHeaders,
  });

  let catalog: Awaited<
    ReturnType<typeof loadCurrentFaireOAuthProductCatalog>
  >;
  try {
    catalog = await loadCurrentFaireOAuthProductCatalog(request);
  } catch (error) {
    if (error instanceof FaireImportError && error.status === 401) {
      return <ManualOrderAccessRequired message={error.message} />;
    }
    throw error;
  }

  return (
    <ManualOrderEditor
      initialOrderDate={todayInEdmonton()}
      mode="create"
      products={publishedProducts(catalog.products)}
    />
  );
}

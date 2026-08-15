import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ManualOrderAccessRequired } from "@/app/components/ManualOrderAccessRequired";
import { ManualOrderEditor } from "@/app/components/ManualOrderEditor";
import { FaireImportError } from "@/lib/faire/client";
import { getManualOrder } from "@/lib/manual-orders/store";
import { loadCurrentFaireOAuthProductCatalog } from "@/lib/product-meta/catalog";
import type { ProductMetadata } from "@/lib/product-meta/types";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Edit manual order · BookishBirdCo",
  description: "Edit a locally saved BookishBirdCo manual order.",
};

interface EditManualOrderPageProps {
  params: Promise<{ id: string }>;
}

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

function publishedProducts(products: ProductMetadata[]): ProductMetadata[] {
  return products
    .filter(
      (product) =>
        product.productStatus?.trim().toLocaleLowerCase("en-US") === "published",
    )
    .sort((left, right) =>
      left.productName.localeCompare(right.productName, undefined, {
        numeric: true,
        sensitivity: "base",
      }),
    );
}

export default async function EditManualOrderPage({
  params,
}: EditManualOrderPageProps) {
  const [{ id }, requestHeaders] = await Promise.all([params, headers()]);
  if (!id.trim()) notFound();

  const request = new Request(
    requestUrl(`/orders/${encodeURIComponent(id)}/edit`, requestHeaders),
    { headers: requestHeaders },
  );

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

  // Authentication and a fresh catalog load must succeed before any manual
  // order data is read from PostgreSQL.
  const order = await getManualOrder(id);
  if (!order) notFound();

  return (
    <ManualOrderEditor
      initialOrder={order}
      mode="edit"
      products={publishedProducts(catalog.products)}
    />
  );
}

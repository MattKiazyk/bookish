import { PRODUCT_META_NO_STORE_HEADERS } from "@/lib/product-meta/http";
import type { ProductMetadataExport } from "@/lib/product-meta/types";

export async function GET(): Promise<Response> {
  try {
    const { listProductMetadata, listProductPropertyConfigs } = await import(
      "@/lib/product-meta/store"
    );
    const exportedAt = new Date().toISOString();
    const [products, configs] = await Promise.all([
      listProductMetadata(),
      listProductPropertyConfigs(),
    ]);
    const payload: ProductMetadataExport = {
      schemaVersion: 2,
      exportedAt,
      products,
      configs,
    };
    const date = exportedAt.slice(0, 10);

    return new Response(`${JSON.stringify(payload, null, 2)}\n`, {
      status: 200,
      headers: {
        ...PRODUCT_META_NO_STORE_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition":
          `attachment; filename="bookishbirdco-product-metadata-${date}.json"`,
      },
    });
  } catch {
    return Response.json(
      {
        error: "Product metadata could not be exported. Try again.",
        code: "PRODUCT_METADATA_EXPORT_FAILED",
      },
      { status: 500, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  }
}

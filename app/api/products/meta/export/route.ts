import {
  faireCatalogErrorResponse,
  loadCurrentFaireProductCatalog,
} from "@/lib/product-meta/catalog";
import { PRODUCT_META_NO_STORE_HEADERS } from "@/lib/product-meta/http";
import type { ProductMetadataExport } from "@/lib/product-meta/types";

export async function GET(request: Request): Promise<Response> {
  try {
    const catalog = await loadCurrentFaireProductCatalog(request);
    const { listProductPropertyConfigs } = await import(
      "@/lib/product-meta/store"
    );
    const exportedAt = new Date().toISOString();
    const configs = await listProductPropertyConfigs();
    const payload: ProductMetadataExport = {
      schemaVersion: 3,
      exportedAt,
      products: catalog.products,
      configs,
      colors: catalog.colors,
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
  } catch (error) {
    const faireErrorResponse = faireCatalogErrorResponse(error);
    if (faireErrorResponse) return faireErrorResponse;
    return Response.json(
      {
        error: "Product metadata could not be exported. Try again.",
        code: "PRODUCT_METADATA_EXPORT_FAILED",
      },
      { status: 500, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  }
}

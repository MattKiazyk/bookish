import {
  faireCatalogErrorResponse,
  loadCurrentFaireProductCatalog,
} from "@/lib/product-meta/catalog";
import {
  isAllowedMutationOrigin,
  PRODUCT_META_NO_STORE_HEADERS,
  productMetadataErrorResponse,
} from "@/lib/product-meta/http";

export async function POST(request: Request): Promise<Response> {
  if (!isAllowedMutationOrigin(request)) {
    return Response.json(
      {
        error: "The Faire product refresh must come from this app.",
        code: "INVALID_PRODUCT_SYNC_ORIGIN",
      },
      { status: 403, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  }

  try {
    const { colors, feed, products } =
      await loadCurrentFaireProductCatalog(request);

    return Response.json(
      {
        products,
        colors,
        synced: feed.products.length,
        variantsSynced: feed.products.reduce(
          (total, product) => total + product.variants.length,
          0,
        ),
        pageCount: feed.pageCount,
        syncedAt: feed.loadedAt,
      },
      { status: 200, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  } catch (error) {
    const faireErrorResponse = faireCatalogErrorResponse(error);
    if (faireErrorResponse) return faireErrorResponse;

    return productMetadataErrorResponse(error);
  }
}

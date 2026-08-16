import {
  faireCatalogErrorResponse,
  loadCurrentFaireProductCatalog,
} from "@/lib/product-meta/catalog";
import {
  isAllowedMutationOrigin,
  MAX_IMPORT_BODY_BYTES,
  PRODUCT_META_NO_STORE_HEADERS,
  ProductMetadataHttpError,
  productMetadataErrorResponse,
  readJsonRequest,
} from "@/lib/product-meta/http";
import {
  parseProductMetadataExport,
  ProductMetadataValidationError,
} from "@/lib/product-meta/validation";
import { selectImportableProductMetadata } from "@/lib/product-meta/merge";

export async function POST(request: Request): Promise<Response> {
  if (!isAllowedMutationOrigin(request)) {
    return Response.json(
      {
        error: "The product metadata import must come from this app.",
        code: "INVALID_PRODUCT_METADATA_ORIGIN",
      },
      { status: 403, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  }

  try {
    const body = await readJsonRequest(request, MAX_IMPORT_BODY_BYTES);
    const payload = parseProductMetadataExport(body);
    const catalog = await loadCurrentFaireProductCatalog(request);
    const products = selectImportableProductMetadata(
      payload.products,
      catalog.feed.products,
    );
    const requestedVariants = payload.products.reduce(
      (total, product) => total + product.variants.length,
      0,
    );
    const importedVariants = products.reduce(
      (total, product) => total + product.variants.length,
      0,
    );
    const { importProductMetadataExport } = await import(
      "@/lib/product-meta/store"
    );
    const total = await importProductMetadataExport(
      products,
      payload.configs,
      payload.colors,
    );

    return Response.json(
      {
        imported: importedVariants,
        ignored: requestedVariants - importedVariants,
        configsImported: payload.configs.length,
        colorsImported: payload.colors.length,
        total,
      },
      { status: 200, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  } catch (error) {
    const faireErrorResponse = faireCatalogErrorResponse(error);
    if (faireErrorResponse) return faireErrorResponse;
    if (error instanceof ProductMetadataValidationError) {
      return productMetadataErrorResponse(
        new ProductMetadataHttpError(error.code, error.message, 400),
      );
    }
    return productMetadataErrorResponse(error);
  }
}

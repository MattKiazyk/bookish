import {
  faireCatalogErrorResponse,
  findFaireProductSource,
  loadCurrentFaireProductCatalog,
} from "@/lib/product-meta/catalog";
import {
  isAllowedMutationOrigin,
  MAX_PATCH_BODY_BYTES,
  PRODUCT_META_NO_STORE_HEADERS,
  ProductMetadataHttpError,
  productMetadataErrorResponse,
  readJsonRequest,
} from "@/lib/product-meta/http";
import {
  parseProductMetadataPatch,
  ProductMetadataValidationError,
} from "@/lib/product-meta/validation";

export async function GET(request: Request): Promise<Response> {
  try {
    const { products, colors } = await loadCurrentFaireProductCatalog(request);
    return Response.json(
      { products, colors },
      { status: 200, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  } catch (error) {
    const faireErrorResponse = faireCatalogErrorResponse(error);
    if (faireErrorResponse) return faireErrorResponse;
    return productMetadataErrorResponse(error);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isAllowedMutationOrigin(request)) {
    return Response.json(
      {
        error: "The product update must come from this app.",
        code: "INVALID_PRODUCT_METADATA_ORIGIN",
      },
      { status: 403, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  }

  try {
    const body = await readJsonRequest(request, MAX_PATCH_BODY_BYTES);
    const patch = parseProductMetadataPatch(body);
    const catalog = await loadCurrentFaireProductCatalog(request, {
      requiredProductId: patch.productId,
    });
    const faireProduct = findFaireProductSource(catalog, patch.productId);
    const { updateProductMetadata } = await import("@/lib/product-meta/store");
    const storedProduct = await updateProductMetadata(patch);

    if (!storedProduct || !faireProduct) {
      return Response.json(
        {
          error: "That product is not in the current Faire catalog.",
          code: "PRODUCT_METADATA_NOT_FOUND",
        },
        { status: 404, headers: PRODUCT_META_NO_STORE_HEADERS },
      );
    }

    const product = {
      ...storedProduct,
      productId: faireProduct.productId,
      productName: faireProduct.productName,
      productStatus: faireProduct.productStatus,
      productType: faireProduct.productType,
      productImageUrl: faireProduct.productImageUrl,
    };

    return Response.json(
      { product },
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

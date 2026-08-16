import {
  faireCatalogErrorResponse,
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
    const catalogVariant = catalog.products
      .find((product) => product.productId === patch.productId)
      ?.variants.find((variant) => variant.variantId === patch.variantId);
    if (!catalogVariant) {
      return Response.json(
        {
          error: "That variant is not in the Faire product catalog.",
          code: "PRODUCT_VARIANT_METADATA_NOT_FOUND",
        },
        { status: 404, headers: PRODUCT_META_NO_STORE_HEADERS },
      );
    }

    const { updateProductMetadata } = await import("@/lib/product-meta/store");
    const variant = await updateProductMetadata(patch);

    if (!variant) {
      return Response.json(
        {
          error: "That variant is not in the Faire product catalog.",
          code: "PRODUCT_VARIANT_METADATA_NOT_FOUND",
        },
        { status: 404, headers: PRODUCT_META_NO_STORE_HEADERS },
      );
    }

    return Response.json(
      { variant },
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

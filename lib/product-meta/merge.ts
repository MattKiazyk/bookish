import type { FaireProductSource } from "@/lib/faire/types";

import type { ProductMetadata } from "./types";

/**
 * Builds the product view from the current Faire feed and persisted local
 * annotations. The Faire feed exclusively controls catalog membership and all
 * Faire-owned fields; database rows can only enrich matching products.
 */
export function mergeFaireProductsWithLocalMetadata(
  faireProducts: readonly FaireProductSource[],
  storedProducts: readonly ProductMetadata[],
  fallbackUpdatedAt: string,
): ProductMetadata[] {
  const storedProductsById = new Map(
    storedProducts.map((product) => [product.productId, product]),
  );

  return faireProducts.map((faireProduct) => {
    const storedProduct = storedProductsById.get(faireProduct.productId);

    return {
      productId: faireProduct.productId,
      productName: faireProduct.productName,
      productStatus: faireProduct.productStatus,
      productType: faireProduct.productType,
      productImageUrl: faireProduct.productImageUrl,
      material: storedProduct?.material ?? null,
      subtype: storedProduct?.subtype ?? null,
      hasStand: storedProduct?.hasStand ?? false,
      hasSticker: storedProduct?.hasSticker ?? false,
      hasBacking: storedProduct?.hasBacking ?? false,
      standColor: storedProduct?.standColor ?? null,
      backingColor: storedProduct?.backingColor ?? null,
      wordsColor: storedProduct?.wordsColor ?? null,
      maxStand: storedProduct?.maxStand ?? null,
      maxBacking: storedProduct?.maxBacking ?? null,
      maxWords: storedProduct?.maxWords ?? null,
      updatedAt: storedProduct?.updatedAt ?? fallbackUpdatedAt,
    };
  });
}

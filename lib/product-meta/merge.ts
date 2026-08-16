import type { FaireProductSource } from "@/lib/faire/types";

import type { ProductMetadata, ProductVariantMetadata } from "./types";

function blankVariant(
  productId: string,
  sourceVariant: FaireProductSource["variants"][number],
  fallbackUpdatedAt: string,
): ProductVariantMetadata {
  return {
    productId,
    variantId: sourceVariant.variantId,
    variantName: sourceVariant.variantName,
    position: sourceVariant.position,
    isDefault: sourceVariant.isDefault,
    isArchived: false,
    needsMetadata: true,
    material: null,
    subtype: null,
    hasStand: false,
    hasSticker: false,
    hasBacking: false,
    standColor: null,
    backingColor: null,
    wordsColor: null,
    maxStand: null,
    maxBacking: null,
    maxWords: null,
    updatedAt: fallbackUpdatedAt,
  };
}

function compareVariants(
  left: ProductVariantMetadata,
  right: ProductVariantMetadata,
): number {
  if (left.isArchived !== right.isArchived) {
    return left.isArchived ? 1 : -1;
  }

  return (
    left.position - right.position ||
    left.variantName.localeCompare(right.variantName, "en-US", {
      sensitivity: "base",
    }) ||
    left.variantId.localeCompare(right.variantId, "en-US")
  );
}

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
    const storedVariantsById = new Map(
      (storedProduct?.variants ?? []).map((variant) => [
        variant.variantId,
        variant,
      ]),
    );
    const currentVariantIds = new Set(
      faireProduct.variants.map((variant) => variant.variantId),
    );
    const currentVariants = faireProduct.variants.map((sourceVariant) => {
      const storedVariant = storedVariantsById.get(sourceVariant.variantId);
      if (!storedVariant) {
        return blankVariant(
          faireProduct.productId,
          sourceVariant,
          fallbackUpdatedAt,
        );
      }

      return {
        ...storedVariant,
        productId: faireProduct.productId,
        variantId: sourceVariant.variantId,
        variantName: sourceVariant.variantName,
        position: sourceVariant.position,
        isDefault: sourceVariant.isDefault,
        isArchived: false,
      };
    });
    const archivedVariants = (storedProduct?.variants ?? [])
      .filter((variant) => !currentVariantIds.has(variant.variantId))
      .map((variant) => ({
        ...variant,
        isDefault: false,
        isArchived: true,
      }));

    return {
      productId: faireProduct.productId,
      productName: faireProduct.productName,
      productStatus: faireProduct.productStatus,
      productType: faireProduct.productType,
      productImageUrl: faireProduct.productImageUrl,
      variants: [...currentVariants, ...archivedVariants].sort(compareVariants),
    };
  });
}

/**
 * Resolves an order/manual-order variant without silently substituting a
 * different multi-variant option. Archived exact matches remain valid for
 * historical orders.
 */
export function findProductVariant(
  product: ProductMetadata,
  variantId: string | null | undefined,
): ProductVariantMetadata | null {
  if (variantId) {
    return (
      product.variants.find((variant) => variant.variantId === variantId) ??
      null
    );
  }

  const activeVariants = product.variants.filter(
    (variant) => !variant.isArchived,
  );
  return (
    activeVariants.find((variant) => variant.isDefault) ??
    (activeVariants.length === 1 ? activeVariants[0] : null)
  );
}

/**
 * Restricts portable metadata to current Faire parent products. Faire controls
 * source fields for current variants. Backup-only variants are historical by
 * definition and are restored as archived even if the backup predates their
 * removal from Faire.
 */
export function selectImportableProductMetadata(
  products: readonly ProductMetadata[],
  currentFaireProducts: readonly FaireProductSource[],
): ProductMetadata[] {
  const currentVariantsByProductId = new Map(
    currentFaireProducts.map((product) => [
      product.productId,
      new Map(
        product.variants.map((variant) => [variant.variantId, variant]),
      ),
    ]),
  );

  return products.flatMap((product) => {
    const currentVariants = currentVariantsByProductId.get(product.productId);
    if (!currentVariants) return [];

    const variants = product.variants.map((variant) => {
      const currentVariant = currentVariants.get(variant.variantId);
      return currentVariant
        ? {
            ...variant,
            variantName: currentVariant.variantName,
            position: currentVariant.position,
            isDefault: currentVariant.isDefault,
            isArchived: false,
          }
        : {
            ...variant,
            isDefault: false,
            isArchived: true,
          };
    });
    return variants.length > 0 ? [{ ...product, variants }] : [];
  });
}

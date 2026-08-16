import type {
  ProductColorOption,
  ProductPropertyConfig,
  ProductVariantMetadata,
} from "./types";

const SEEDED_AT = "2026-08-15T00:00:00.000Z";

export const SEEDED_PRODUCT_COLORS: ProductColorOption[] = [
  { id: "white", name: "White", createdAt: SEEDED_AT },
  { id: "red", name: "Red", createdAt: SEEDED_AT },
];

export const SEEDED_PRODUCT_PROPERTY_CONFIGS: ProductPropertyConfig[] = [
  {
    id: "subtype-street-material-acrylic",
    productType: null,
    subtype: "street",
    material: "acrylic",
    maxStand: 30,
    maxBacking: 18,
    maxWords: 20,
    updatedAt: SEEDED_AT,
  },
  {
    id: "type-sign-material-wood",
    productType: "Sign",
    subtype: null,
    material: "wood",
    maxStand: 15,
    maxBacking: 6,
    maxWords: null,
    updatedAt: SEEDED_AT,
  },
  {
    id: "type-sign-material-acrylic",
    productType: "Sign",
    subtype: null,
    material: "acrylic",
    maxStand: 9,
    maxBacking: 9,
    maxWords: null,
    updatedAt: SEEDED_AT,
  },
  {
    id: "type-ornament-material-acrylic",
    productType: "Ornament",
    subtype: null,
    material: "acrylic",
    maxStand: null,
    maxBacking: 999,
    maxWords: 999,
    updatedAt: SEEDED_AT,
  },
];

function normalized(value: string | null): string | null {
  const normalizedValue = value?.trim().toLocaleLowerCase("en-US") ?? "";
  return normalizedValue || null;
}

export function findProductPropertyConfig(
  product: {
    productType: string | null;
    subtype: string | null;
    material: string | null;
  },
  configs: ProductPropertyConfig[],
): ProductPropertyConfig | null {
  const material = normalized(product.material);
  if (!material) {
    return null;
  }

  const materialConfigs = configs.filter(
    (config) => normalized(config.material) === material,
  );
  const subtype = normalized(product.subtype);
  if (subtype) {
    const subtypeConfig = materialConfigs.find(
      (config) =>
        normalized(config.subtype) === subtype && config.productType === null,
    );
    if (subtypeConfig) {
      return subtypeConfig;
    }
  }

  const productType = normalized(product.productType);
  if (!productType) {
    return null;
  }

  return (
    materialConfigs.find(
      (config) =>
        normalized(config.productType) === productType && config.subtype === null,
    ) ?? null
  );
}

export function applyProductPropertyConfig(
  variant: ProductVariantMetadata,
  productType: string | null,
  configs: ProductPropertyConfig[],
): ProductVariantMetadata {
  const config = findProductPropertyConfig(
    {
      productType,
      subtype: variant.subtype,
      material: variant.material,
    },
    configs,
  );

  return {
    ...variant,
    maxStand: config?.maxStand ?? null,
    maxBacking: config?.maxBacking ?? null,
    maxWords: config?.maxWords ?? null,
  };
}

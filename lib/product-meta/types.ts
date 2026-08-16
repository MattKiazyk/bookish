export interface ProductVariantMetadata {
  productId: string;
  variantId: string;
  /** Faire's original variant name. `isDefault` controls the display label. */
  variantName: string;
  /** Stable source order from the latest Faire catalog response. */
  position: number;
  /** True for a synthetic variant or the sole active Faire variant. */
  isDefault: boolean;
  /** True when a previously known variant is no longer returned by Faire. */
  isArchived: boolean;
  /** True until a newly discovered, blank variant is explicitly configured. */
  needsMetadata: boolean;
  material: string | null;
  subtype: string | null;
  hasStand: boolean;
  hasSticker: boolean;
  hasBacking: boolean;
  standColor: string | null;
  backingColor: string | null;
  wordsColor: string | null;
  maxStand: number | null;
  maxBacking: number | null;
  maxWords: number | null;
  updatedAt: string;
}

export interface ProductMetadata {
  productId: string;
  productName: string;
  productStatus: string | null;
  productType: string | null;
  productImageUrl: string | null;
  variants: ProductVariantMetadata[];
}

export interface ProductColorOption {
  id: string;
  name: string;
  createdAt: string;
}

export interface ProductPropertyConfig {
  id: string;
  productType: string | null;
  subtype: string | null;
  material: string;
  maxStand: number | null;
  maxBacking: number | null;
  maxWords: number | null;
  updatedAt: string;
}

export interface ProductMetadataExport {
  schemaVersion: 4;
  exportedAt: string;
  products: ProductMetadata[];
  configs: ProductPropertyConfig[];
  colors: ProductColorOption[];
}

export type EditableProductMetadata = Pick<
  ProductVariantMetadata,
  | "material"
  | "subtype"
  | "hasStand"
  | "hasSticker"
  | "hasBacking"
  | "standColor"
  | "backingColor"
  | "wordsColor"
>;

export type ProductMetadataPatch = Partial<EditableProductMetadata> & {
  productId: string;
  variantId: string;
};

export interface ProductMetadataListResponse {
  products: ProductMetadata[];
  colors: ProductColorOption[];
}

export interface ProductMetadataPatchResponse {
  variant: ProductVariantMetadata;
}

export interface ProductMetadataImportResponse {
  imported: number;
  ignored: number;
  configsImported: number;
  colorsImported: number;
  total: number;
}

export type ProductPropertyConfigPatch = Pick<
  ProductPropertyConfig,
  "id" | "maxStand" | "maxBacking" | "maxWords"
>;

export interface ProductPropertyConfigListResponse {
  configs: ProductPropertyConfig[];
  colors: ProductColorOption[];
}

export interface ProductPropertyConfigPatchResponse {
  config: ProductPropertyConfig;
}

export interface ProductColorCreate {
  name: string;
}

export interface ProductColorCreateResponse {
  color: ProductColorOption;
}

export interface ProductMetadata {
  productId: string;
  productName: string;
  productStatus: string | null;
  productType: string | null;
  material: string | null;
  subtype: string | null;
  hasStand: boolean;
  hasSticker: boolean;
  hasBacking: boolean;
  maxStand: number | null;
  maxBacking: number | null;
  maxWords: number | null;
  updatedAt: string;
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
  schemaVersion: 1 | 2;
  exportedAt: string;
  products: ProductMetadata[];
  configs: ProductPropertyConfig[];
}

export type EditableProductMetadata = Pick<
  ProductMetadata,
  | "material"
  | "subtype"
  | "hasStand"
  | "hasSticker"
  | "hasBacking"
>;

export type ProductMetadataPatch = Partial<EditableProductMetadata> & {
  productId: string;
};

export interface ProductMetadataListResponse {
  products: ProductMetadata[];
}

export interface ProductMetadataPatchResponse {
  product: ProductMetadata;
}

export interface ProductMetadataImportResponse {
  imported: number;
  configsImported: number;
  total: number;
}

export type ProductPropertyConfigPatch = Pick<
  ProductPropertyConfig,
  "id" | "maxStand" | "maxBacking" | "maxWords"
>;

export interface ProductPropertyConfigListResponse {
  configs: ProductPropertyConfig[];
}

export interface ProductPropertyConfigPatchResponse {
  config: ProductPropertyConfig;
}

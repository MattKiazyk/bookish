export interface ImportedMoney {
  /** Integer amount in the currency's minor unit (for example, cents). */
  amountMinor: number;
  currencyCode: string | null;
}

export interface ImportedCustomization {
  name: string;
  value: string;
}

export interface ImportedAddress {
  name: string | null;
  company: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  countryCode: string | null;
}

export interface ImportedRetailer {
  id: string | null;
  name: string | null;
}

export interface ImportedOrderItem {
  id: string;
  productId: string | null;
  variantId: string | null;
  productName: string;
  variantName: string | null;
  sku: string | null;
  quantity: number;
  state: string | null;
  unitPrice: ImportedMoney | null;
  totalPrice: ImportedMoney | null;
  customizations: ImportedCustomization[];
}

export interface ImportedOrder {
  id: string;
  displayId: string;
  state: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  retailer: ImportedRetailer;
  shippingAddress: ImportedAddress | null;
  items: ImportedOrderItem[];
  itemCount: number;
  totalQuantity: number;
  subtotal: ImportedMoney | null;
  total: ImportedMoney | null;
}

export interface ImportOrdersResponse {
  orders: ImportedOrder[];
  pageCount: number;
  importedAt: string;
  /** Highest valid order update timestamp returned by this import. */
  watermark: string | null;
}

/** Read-only Faire fields used as the source of local product records. */
export interface FaireProductVariantSource {
  variantId: string;
  /** Faire's original name, even when the sole variant displays as Default. */
  variantName: string;
  position: number;
  isDefault: boolean;
}

export interface FaireProductSource {
  productId: string;
  productName: string;
  productStatus: string | null;
  productType: string | null;
  productImageUrl: string | null;
  variants: FaireProductVariantSource[];
}

export interface FaireProductsResponse {
  products: FaireProductSource[];
  pageCount: number;
  loadedAt: string;
}

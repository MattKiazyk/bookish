export const MANUAL_ORDER_STATUSES = [
  "DRAFT",
  "NEW",
  "PROCESSING",
  "BACKORDERED",
  "PENDING_RETAILER_CONFIRMATION",
  "PRE_TRANSIT",
  "IN_TRANSIT",
  "DELIVERED",
  "CANCELED",
] as const;

export type ManualOrderStatus = (typeof MANUAL_ORDER_STATUSES)[number];

export interface ManualOrderItem {
  id: string;
  productId: string;
  variantId: string | null;
  quantity: number;
  position: number;
  productName: string;
  variantName: string | null;
  variantIsArchived: boolean;
  productStatus: string | null;
  productType: string | null;
  productImageUrl: string | null;
}

export interface ManualOrder {
  id: string;
  displayId: string;
  customerName: string;
  orderDate: string;
  poNumber: string | null;
  status: ManualOrderStatus;
  items: ManualOrderItem[];
  createdAt: string;
  updatedAt: string;
}

export interface ManualOrderItemInput {
  productId: string;
  variantId: string;
  quantity: number;
}

export interface ManualOrderInput {
  customerName: string;
  orderDate: string;
  poNumber?: string | null;
  status: ManualOrderStatus;
  items: ManualOrderItemInput[];
}

export interface ValidatedManualOrderInput
  extends Omit<ManualOrderInput, "poNumber"> {
  poNumber: string | null;
}

export interface ManualOrdersResponse {
  orders: ManualOrder[];
}

export interface ManualOrderResponse {
  order: ManualOrder;
}

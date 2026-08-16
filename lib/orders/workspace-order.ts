import type { ImportedOrder, ImportedOrderItem } from "@/lib/faire/types";
import type {
  ManualOrder,
  ManualOrderItem,
} from "@/lib/manual-orders/types";

export type WorkspaceOrderSource = "faire" | "manual";

export interface WorkspaceOrderItem extends ImportedOrderItem {
  productImageUrl: string | null;
}

export interface WorkspaceOrder extends ImportedOrder {
  source: WorkspaceOrderSource;
  sourceId: string;
  manualOrderId: string | null;
  orderDate: string | null;
  poNumber: string | null;
  items: WorkspaceOrderItem[];
}

function faireItemToWorkspaceItem(item: ImportedOrderItem): WorkspaceOrderItem {
  return {
    ...item,
    productImageUrl: null,
  };
}

function manualItemToWorkspaceItem(item: ManualOrderItem): WorkspaceOrderItem {
  return {
    id: `manual-item:${item.id}`,
    productId: item.productId,
    variantId: item.variantId,
    productName: item.productName,
    variantName: item.variantName,
    sku: null,
    quantity: item.quantity,
    state: null,
    unitPrice: null,
    totalPrice: null,
    customizations: [],
    productImageUrl: item.productImageUrl,
  };
}

export function faireOrderToWorkspaceOrder(order: ImportedOrder): WorkspaceOrder {
  return {
    ...order,
    id: `faire:${order.id}`,
    source: "faire",
    sourceId: order.id,
    manualOrderId: null,
    orderDate: order.createdAt,
    poNumber: null,
    items: order.items.map(faireItemToWorkspaceItem),
  };
}

export function manualOrderToWorkspaceOrder(order: ManualOrder): WorkspaceOrder {
  const items = [...order.items]
    .sort((left, right) => left.position - right.position)
    .map(manualItemToWorkspaceItem);

  return {
    id: `manual:${order.id}`,
    displayId: order.displayId,
    state: order.status,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    retailer: {
      id: null,
      name: order.customerName,
    },
    shippingAddress: null,
    items,
    itemCount: items.length,
    totalQuantity: items.reduce((total, item) => total + item.quantity, 0),
    subtotal: null,
    total: null,
    source: "manual",
    sourceId: order.id,
    manualOrderId: order.id,
    orderDate: order.orderDate,
    poNumber: order.poNumber,
  };
}

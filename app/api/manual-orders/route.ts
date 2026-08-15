import {
  isAllowedManualOrderMutationOrigin,
  MANUAL_ORDER_NO_STORE_HEADERS,
  manualOrderErrorResponse,
  readManualOrderInput,
} from "@/lib/manual-orders/http";
import {
  createManualOrder,
  listManualOrders,
} from "@/lib/manual-orders/store";
import { assertPublishedManualOrderProducts } from "@/lib/manual-orders/validation";
import {
  loadCurrentFaireOAuthProductCatalog,
  verifyFaireOAuthRequestAuthorization,
} from "@/lib/product-meta/catalog";

export async function GET(request: Request): Promise<Response> {
  try {
    await verifyFaireOAuthRequestAuthorization(request);
    const orders = await listManualOrders();
    return Response.json(
      { orders },
      { status: 200, headers: MANUAL_ORDER_NO_STORE_HEADERS },
    );
  } catch (error) {
    return manualOrderErrorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isAllowedManualOrderMutationOrigin(request)) {
    return Response.json(
      {
        error: "The manual order must be created from this app.",
        code: "INVALID_MANUAL_ORDER_ORIGIN",
      },
      { status: 403, headers: MANUAL_ORDER_NO_STORE_HEADERS },
    );
  }

  try {
    const catalog = await loadCurrentFaireOAuthProductCatalog(request);
    const input = await readManualOrderInput(request);
    assertPublishedManualOrderProducts(
      [...new Set(input.items.map((item) => item.productId))],
      catalog.feed.products,
    );
    const order = await createManualOrder(input);
    return Response.json(
      { order },
      { status: 201, headers: MANUAL_ORDER_NO_STORE_HEADERS },
    );
  } catch (error) {
    return manualOrderErrorResponse(error);
  }
}

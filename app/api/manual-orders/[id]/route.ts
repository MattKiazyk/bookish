import {
  isAllowedManualOrderMutationOrigin,
  MANUAL_ORDER_NO_STORE_HEADERS,
  ManualOrderHttpError,
  manualOrderErrorResponse,
  readManualOrderInput,
} from "@/lib/manual-orders/http";
import {
  deleteManualOrder,
  getManualOrder,
  updateManualOrder,
} from "@/lib/manual-orders/store";
import {
  assertAvailableManualOrderVariants,
  newManualOrderVariantSelections,
} from "@/lib/manual-orders/validation";
import {
  loadCurrentFaireOAuthProductCatalog,
  verifyFaireOAuthRequestAuthorization,
} from "@/lib/product-meta/catalog";

interface ManualOrderRouteContext {
  params: Promise<{ id: string }>;
}

function notFound(): ManualOrderHttpError {
  return new ManualOrderHttpError(
    "MANUAL_ORDER_NOT_FOUND",
    "That manual order was not found.",
    404,
  );
}

async function readId(context: ManualOrderRouteContext): Promise<string> {
  const { id } = await context.params;
  if (!id.trim()) throw notFound();
  return id;
}

export async function GET(
  request: Request,
  context: ManualOrderRouteContext,
): Promise<Response> {
  try {
    await verifyFaireOAuthRequestAuthorization(request);
    const order = await getManualOrder(await readId(context));
    if (!order) throw notFound();
    return Response.json(
      { order },
      { status: 200, headers: MANUAL_ORDER_NO_STORE_HEADERS },
    );
  } catch (error) {
    return manualOrderErrorResponse(error);
  }
}

async function replaceManualOrder(
  request: Request,
  context: ManualOrderRouteContext,
): Promise<Response> {
  if (!isAllowedManualOrderMutationOrigin(request)) {
    return Response.json(
      {
        error: "The manual order must be updated from this app.",
        code: "INVALID_MANUAL_ORDER_ORIGIN",
      },
      { status: 403, headers: MANUAL_ORDER_NO_STORE_HEADERS },
    );
  }

  try {
    const catalog = await loadCurrentFaireOAuthProductCatalog(request);
    const input = await readManualOrderInput(request);
    const id = await readId(context);
    const existing = await getManualOrder(id);
    if (!existing) throw notFound();

    assertAvailableManualOrderVariants(
      newManualOrderVariantSelections(existing.items, input.items),
      catalog.feed.products,
    );
    const order = await updateManualOrder(id, input);
    if (!order) throw notFound();
    return Response.json(
      { order },
      { status: 200, headers: MANUAL_ORDER_NO_STORE_HEADERS },
    );
  } catch (error) {
    return manualOrderErrorResponse(error);
  }
}

export async function PUT(
  request: Request,
  context: ManualOrderRouteContext,
): Promise<Response> {
  return replaceManualOrder(request, context);
}

export async function PATCH(
  request: Request,
  context: ManualOrderRouteContext,
): Promise<Response> {
  return replaceManualOrder(request, context);
}

export async function DELETE(
  request: Request,
  context: ManualOrderRouteContext,
): Promise<Response> {
  if (!isAllowedManualOrderMutationOrigin(request)) {
    return Response.json(
      {
        error: "The manual order must be deleted from this app.",
        code: "INVALID_MANUAL_ORDER_ORIGIN",
      },
      { status: 403, headers: MANUAL_ORDER_NO_STORE_HEADERS },
    );
  }

  try {
    await verifyFaireOAuthRequestAuthorization(request);
    const deleted = await deleteManualOrder(await readId(context));
    if (!deleted) throw notFound();
    return new Response(null, {
      status: 204,
      headers: MANUAL_ORDER_NO_STORE_HEADERS,
    });
  } catch (error) {
    return manualOrderErrorResponse(error);
  }
}

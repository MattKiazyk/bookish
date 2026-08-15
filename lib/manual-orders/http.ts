import { FaireImportError } from "@/lib/faire/client";

import type { ValidatedManualOrderInput } from "./types";
import {
  ManualOrderValidationError,
  parseManualOrderInput,
} from "./validation";

export const MANUAL_ORDER_NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

export const MAX_MANUAL_ORDER_BODY_BYTES = 1024 * 1024;

export class ManualOrderHttpError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "ManualOrderHttpError";
    this.code = code;
    this.status = status;
  }
}

export function isAllowedManualOrderMutationOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) return true;

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export async function readManualOrderInput(
  request: Request,
): Promise<ValidatedManualOrderInput> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength) {
    const bytes = Number(contentLength);
    if (Number.isFinite(bytes) && bytes > MAX_MANUAL_ORDER_BODY_BYTES) {
      throw new ManualOrderHttpError(
        "MANUAL_ORDER_BODY_TOO_LARGE",
        "The manual order request is too large.",
        413,
      );
    }
  }

  let body: ArrayBuffer;
  try {
    body = await request.arrayBuffer();
  } catch {
    throw new ManualOrderHttpError(
      "INVALID_MANUAL_ORDER_BODY",
      "The manual order request body could not be read.",
      400,
    );
  }
  if (body.byteLength > MAX_MANUAL_ORDER_BODY_BYTES) {
    throw new ManualOrderHttpError(
      "MANUAL_ORDER_BODY_TOO_LARGE",
      "The manual order request is too large.",
      413,
    );
  }

  const text = new TextDecoder().decode(body);
  if (!text.trim()) {
    throw new ManualOrderHttpError(
      "INVALID_MANUAL_ORDER_BODY",
      "The manual order request body cannot be empty.",
      400,
    );
  }

  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    throw new ManualOrderHttpError(
      "INVALID_MANUAL_ORDER_BODY",
      "The manual order request body must be valid JSON.",
      400,
    );
  }
  return parseManualOrderInput(value);
}

export function manualOrderErrorResponse(error: unknown): Response {
  if (error instanceof FaireImportError) {
    return Response.json(
      { error: error.message, code: error.code },
      {
        status: error.status,
        headers: MANUAL_ORDER_NO_STORE_HEADERS,
      },
    );
  }
  if (error instanceof ManualOrderHttpError) {
    return Response.json(
      { error: error.message, code: error.code },
      {
        status: error.status,
        headers: MANUAL_ORDER_NO_STORE_HEADERS,
      },
    );
  }
  if (error instanceof ManualOrderValidationError) {
    return Response.json(
      { error: error.message, code: error.code },
      { status: 400, headers: MANUAL_ORDER_NO_STORE_HEADERS },
    );
  }

  return Response.json(
    {
      error: "The manual order request could not be completed. Try again.",
      code: "MANUAL_ORDER_FAILED",
    },
    { status: 500, headers: MANUAL_ORDER_NO_STORE_HEADERS },
  );
}

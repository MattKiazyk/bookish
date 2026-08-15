import assert from "node:assert/strict";
import test from "node:test";

import { GET as finishOauth } from "../app/api/faire/oauth/callback/route.ts";
import { GET as startOauth } from "../app/api/faire/oauth/start/route.ts";
import { POST as importOrders } from "../app/api/faire/orders/import/route.ts";

const oauthEnvironment = {
  FAIRE_ACCESS_TOKEN: null,
  FAIRE_APPLICATION_ID: "app_test_123",
  FAIRE_APPLICATION_SECRET: "secret_test_456",
  FAIRE_OAUTH_ACCESS_TOKEN: null,
  FAIRE_OAUTH_REDIRECT_URL: "http://localhost/api/faire/oauth/callback",
  FAIRE_API_BASE_URL: null,
  FAIRE_IMPORT_MAX_PAGES: null,
};

async function withProcessEnvironment(values, callback) {
  const original = Object.fromEntries(
    Object.keys(values).map((key) => [key, process.env[key]]),
  );
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  try {
    return await callback();
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function cookiePair(response, name) {
  const values =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  const pattern = new RegExp(`(?:^|[,\\s])${name}=([^;,]*)`);
  for (const value of values) {
    const match = value.match(pattern);
    if (match) return `${name}=${match[1]}`;
  }
  return null;
}

test("rejects an invalid order-import timestamp before contacting Faire", async () => {
  const response = await importOrders(
    new Request("http://localhost/api/faire/orders/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ updatedAtMin: "not-a-timestamp" }),
    }),
  );
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, "INVALID_IMPORT_REQUEST");
});

test("imports live orders with a server-only brand API token", async () => {
  await withProcessEnvironment(
    {
      ...oauthEnvironment,
      FAIRE_ACCESS_TOKEN: "brand_api_token",
      FAIRE_APPLICATION_ID: null,
      FAIRE_APPLICATION_SECRET: null,
    },
    async () => {
      const originalFetch = globalThis.fetch;
      let outboundHeaders;
      globalThis.fetch = async (_input, init = {}) => {
        outboundHeaders = new Headers(init.headers);
        return Response.json({ orders: [], cursor: "" });
      };
      try {
        const response = await importOrders(
          new Request("http://localhost/api/faire/orders/import", {
            method: "POST",
          }),
        );
        assert.equal(response.status, 200);
        assert.equal(outboundHeaders.get("X-FAIRE-ACCESS-TOKEN"), "brand_api_token");
        assert.equal(outboundHeaders.get("X-FAIRE-OAUTH-ACCESS-TOKEN"), null);
        assert.equal((await response.json()).pageCount, 1);
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  );
});

test("starts Faire OAuth with a protected state and both read scopes", async () => {
  await withProcessEnvironment(oauthEnvironment, async () => {
    const response = await startOauth(
      new Request("http://localhost/api/faire/oauth/start"),
    );
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get("location"));
    assert.equal(location.origin, "https://faire.com");
    assert.equal(location.searchParams.get("applicationId"), "app_test_123");
    assert.deepEqual(location.searchParams.getAll("scope"), [
      "READ_ORDERS",
      "READ_PRODUCTS",
    ]);
    assert.match(location.searchParams.get("state") ?? "", /^[A-Za-z0-9_-]{43}$/);
    assert.doesNotMatch(location.toString(), /secret_test_456/);
    assert.match(response.headers.get("set-cookie") ?? "", /HttpOnly/);
  });
});

test("exchanges OAuth, keeps the token encrypted, and uses it for imports", async () => {
  await withProcessEnvironment(oauthEnvironment, async () => {
    const startResponse = await startOauth(
      new Request("http://localhost/api/faire/oauth/start"),
    );
    const location = new URL(startResponse.headers.get("location"));
    const state = location.searchParams.get("state");
    const stateCookie = cookiePair(
      startResponse,
      "bookishbirdco_faire_oauth_state",
    );
    assert.ok(state && stateCookie);

    const originalFetch = globalThis.fetch;
    let tokenRequestBody;
    let importToken;
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      if (url.pathname.endsWith("/external-api-oauth2/token")) {
        tokenRequestBody = JSON.parse(String(init.body));
        return Response.json({
          access_token: "private_oauth_access_token",
          token_type: "BEARER",
        });
      }
      if (url.pathname.endsWith("/external-api/v2/orders")) {
        importToken = new Headers(init.headers).get(
          "X-FAIRE-OAUTH-ACCESS-TOKEN",
        );
        return Response.json({ orders: [], cursor: "" });
      }
      throw new Error(`Unexpected outbound request: ${url}`);
    };

    try {
      const callbackResponse = await finishOauth(
        new Request(
          `http://localhost/api/faire/oauth/callback?authorization_code=auth_code_123&state=${encodeURIComponent(state)}`,
          { headers: { cookie: stateCookie } },
        ),
      );
      assert.equal(callbackResponse.status, 303);
      assert.deepEqual(tokenRequestBody.scope, ["READ_ORDERS", "READ_PRODUCTS"]);
      assert.equal(tokenRequestBody.authorization_code, "auth_code_123");

      const setCookies = callbackResponse.headers.getSetCookie().join("\n");
      assert.match(setCookies, /bookishbirdco_faire_oauth_token=/);
      assert.doesNotMatch(setCookies, /private_oauth_access_token/);

      const tokenCookie = cookiePair(
        callbackResponse,
        "bookishbirdco_faire_oauth_token",
      );
      assert.ok(tokenCookie);
      const importResponse = await importOrders(
        new Request("http://localhost/api/faire/orders/import", {
          method: "POST",
          headers: { cookie: tokenCookie },
        }),
      );
      assert.equal(importResponse.status, 200);
      assert.equal(importToken, "private_oauth_access_token");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("rejects conflicting OAuth callback code aliases without contacting Faire", async () => {
  await withProcessEnvironment(oauthEnvironment, async () => {
    const startResponse = await startOauth(
      new Request("http://localhost/api/faire/oauth/start"),
    );
    const location = new URL(startResponse.headers.get("location"));
    const state = location.searchParams.get("state");
    const stateCookie = cookiePair(
      startResponse,
      "bookishbirdco_faire_oauth_state",
    );
    assert.ok(state && stateCookie);

    const originalFetch = globalThis.fetch;
    let contactedFaire = false;
    globalThis.fetch = async () => {
      contactedFaire = true;
      return Response.json({ access_token: "unexpected" });
    };
    try {
      const response = await finishOauth(
        new Request(
          `http://localhost/api/faire/oauth/callback?code=one&authorizationCode=two&state=${encodeURIComponent(state)}`,
          { headers: { cookie: stateCookie } },
        ),
      );
      assert.equal(response.status, 303);
      assert.match(response.headers.get("location"), /faire_error=missing_code/);
      assert.equal(contactedFaire, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

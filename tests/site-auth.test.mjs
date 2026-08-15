import assert from "node:assert/strict";
import test from "node:test";

import { NextRequest } from "next/server";

import { POST as unlockSite } from "../app/api/site-auth/unlock/route.ts";
import {
  createSiteSessionToken,
  getSiteAuthConfiguration,
  SITE_SESSION_MAX_AGE_SECONDS,
  verifySiteSessionToken,
} from "../lib/site-auth.ts";
import { config as proxyConfig, proxy } from "../proxy.ts";

const siteAuthEnvironment = {
  SITE_PASSWORD: "correct horse battery staple",
  SITE_SESSION_SECRET: "test-session-secret-that-is-separate-and-long",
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

function unlockRequest(password, returnTo = "/", origin = "http://localhost") {
  return new Request(`${origin}/api/site-auth/unlock`, {
    body: new URLSearchParams({ password, returnTo }),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    method: "POST",
  });
}

function cookiePair(response, name) {
  const setCookie = response.headers.get("set-cookie") ?? "";
  const match = setCookie.match(new RegExp(`(?:^|[,\\s])${name}=([^;,]*)`));
  return match ? `${name}=${match[1]}` : null;
}

test("site session tokens enforce their signed 30-day lifetime", async () => {
  const configuration = {
    password: siteAuthEnvironment.SITE_PASSWORD,
    sessionSecret: siteAuthEnvironment.SITE_SESSION_SECRET,
  };
  const now = Date.UTC(2026, 7, 15, 12);
  const token = await createSiteSessionToken(configuration, now);

  assert.equal(await verifySiteSessionToken(token, configuration, now), true);
  assert.equal(
    await verifySiteSessionToken(
      token,
      configuration,
      now + SITE_SESSION_MAX_AGE_SECONDS * 1_000 + 1_000,
    ),
    false,
  );
});

test("rotating either site secret invalidates existing sessions", async () => {
  const configuration = {
    password: siteAuthEnvironment.SITE_PASSWORD,
    sessionSecret: siteAuthEnvironment.SITE_SESSION_SECRET,
  };
  const token = await createSiteSessionToken(configuration);

  assert.equal(
    await verifySiteSessionToken(token, {
      ...configuration,
      password: "a replacement password",
    }),
    false,
  );
  assert.equal(
    await verifySiteSessionToken(token, {
      ...configuration,
      sessionSecret: "a-replacement-session-secret-that-is-long",
    }),
    false,
  );
});

test("site access fails closed for weak or reused signing secrets", async () => {
  await withProcessEnvironment(
    { SITE_PASSWORD: "same-secret", SITE_SESSION_SECRET: "same-secret" },
    async () => assert.throws(() => getSiteAuthConfiguration()),
  );
  await withProcessEnvironment(
    { SITE_PASSWORD: "password", SITE_SESSION_SECRET: "too-short" },
    async () => assert.throws(() => getSiteAuthConfiguration()),
  );
});

test("the unlock route rejects a wrong password without setting a session", async () => {
  await withProcessEnvironment(siteAuthEnvironment, async () => {
    const response = await unlockSite(unlockRequest("incorrect", "/orders/new"));

    assert.equal(response.status, 303);
    assert.equal(
      response.headers.get("location"),
      "http://localhost/unlock?error=invalid-password&returnTo=%2Forders%2Fnew",
    );
    assert.equal(response.headers.get("set-cookie"), null);
  });
});

test("the unlock route rejects oversized unauthenticated bodies", async () => {
  await withProcessEnvironment(siteAuthEnvironment, async () => {
    const response = await unlockSite(
      new Request("http://localhost/api/site-auth/unlock", {
        body: `password=${"x".repeat(5_000)}`,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
      }),
    );

    assert.equal(response.status, 303);
    assert.equal(response.headers.get("set-cookie"), null);
  });
});

test("the unlock route sets a protected 30-day cookie and rejects open redirects", async () => {
  await withProcessEnvironment(siteAuthEnvironment, async () => {
    const response = await unlockSite(
      unlockRequest(
        siteAuthEnvironment.SITE_PASSWORD,
        "https://attacker.test/",
        "https://tracking.bookishbirdco.com",
      ),
    );

    assert.equal(response.status, 303);
    assert.equal(
      response.headers.get("location"),
      "https://tracking.bookishbirdco.com/",
    );
    const setCookie = response.headers.get("set-cookie") ?? "";
    assert.match(setCookie, /bookishbirdco_site_session=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Secure/i);
    assert.match(setCookie, new RegExp(`Max-Age=${SITE_SESSION_MAX_AGE_SECONDS}`));
    assert.doesNotMatch(setCookie, /correct horse battery staple/);
  });
});

test("the site gate redirects page navigation and rejects programmatic API access", async () => {
  await withProcessEnvironment(siteAuthEnvironment, async () => {
    const pageResponse = await proxy(
      new NextRequest("http://localhost/orders/new?draft=1", {
        headers: { accept: "text/html" },
      }),
    );
    assert.equal(pageResponse.status, 307);
    assert.equal(
      pageResponse.headers.get("location"),
      "http://localhost/unlock?returnTo=%2Forders%2Fnew%3Fdraft%3D1",
    );

    const apiResponse = await proxy(
      new NextRequest("http://localhost/api/products/meta"),
    );
    assert.equal(apiResponse.status, 401);
    assert.deepEqual(await apiResponse.json(), {
      error: "Authentication required.",
    });
  });
});

test("the proxy matcher covers all non-framework paths", () => {
  assert.equal(proxyConfig.matcher, "/((?!_next/).*)");
});

test("the site gate fails closed and renews valid sessions", async () => {
  await withProcessEnvironment(
    { SITE_PASSWORD: null, SITE_SESSION_SECRET: null },
    async () => {
      const response = await proxy(
        new NextRequest("http://localhost/api/faire/products"),
      );
      assert.equal(response.status, 503);
    },
  );

  await withProcessEnvironment(siteAuthEnvironment, async () => {
    const unlockResponse = await unlockSite(
      unlockRequest(siteAuthEnvironment.SITE_PASSWORD),
    );
    const sessionCookie = cookiePair(
      unlockResponse,
      "bookishbirdco_site_session",
    );
    assert.ok(sessionCookie);

    const response = await proxy(
      new NextRequest("http://localhost/", {
        headers: { cookie: sessionCookie },
      }),
    );
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("set-cookie") ?? "",
      new RegExp(`Max-Age=${SITE_SESSION_MAX_AGE_SECONDS}`),
    );
  });
});

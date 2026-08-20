import assert from "node:assert/strict";
import { test } from "node:test";
import worker, { internals } from "../src/index.js";

function environment() {
  const calls = [];
  return {
    calls,
    env: {
      UPLOAD_PASSWORD: "correct-horse",
      PUBLIC_BUCKET_URL: "https://public.example.test",
      FILES: {
        async put(key, body, options) {
          const bytes = new Uint8Array(await new Response(body).arrayBuffer());
          calls.push({ key, bytes, options });
          return { size: bytes.byteLength, uploaded: new Date("2026-08-20T12:00:00.000Z") };
        },
      },
      ASSETS: {
        async fetch() {
          return new Response("asset");
        },
      },
    },
  };
}

test("rejects an upload without the private key", async () => {
  const { env, calls } = environment();
  const response = await worker.fetch(
    new Request("https://app.example.test/api/upload", { method: "POST", body: "hello" }),
    env,
  );

  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
});

test("uploads a file and returns its encoded public R2 URL", async () => {
  const { env, calls } = environment();
  const response = await worker.fetch(
    new Request("https://app.example.test/api/upload", {
      method: "POST",
      headers: {
        authorization: "Bearer correct-horse",
        "content-type": "image/png",
        "x-file-name": encodeURIComponent("My diagram (final).png"),
      },
      body: "image bytes",
    }),
    env,
  );

  const payload = await response.json();
  assert.equal(response.status, 201);
  assert.match(payload.key, /^uploads\/2026\/08\/[0-9a-f-]+-My-diagram-final.png$/);
  assert.equal(payload.url, `https://public.example.test/${payload.key}`);
  assert.equal(payload.name, "My diagram (final).png");
  assert.equal(payload.size, 11);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.httpMetadata.contentType, "image/png");
  assert.match(calls[0].options.httpMetadata.contentDisposition, /^inline;/);
});

test("uses constant-time comparison semantics for access keys", () => {
  assert.equal(internals.constantTimeEqual("same", "same"), true);
  assert.equal(internals.constantTimeEqual("same", "nope"), false);
  assert.equal(internals.constantTimeEqual("short", "a much longer value"), false);
});

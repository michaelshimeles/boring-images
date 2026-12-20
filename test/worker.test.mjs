import assert from "node:assert/strict";
import { test } from "node:test";
import worker, { internals } from "../src/index.js";

const STORED_KEY = "uploads/2026/12/3f2b8c1e-9a4d-4c6b-8e21-0b7d5f9a1c33-My-diagram-final.png";

function environment({ objects = [], deleteError = null } = {}) {
  const calls = [];
  const deletes = [];
  const stored = new Set(objects);
  return {
    calls,
    deletes,
    stored,
    env: {
      UPLOAD_PASSWORD: "correct-horse",
      PUBLIC_BUCKET_URL: "https://public.example.test",
      FILES: {
        async put(key, body, options) {
          const bytes = new Uint8Array(await new Response(body).arrayBuffer());
          calls.push({ key, bytes, options });
          stored.add(key);
          return { size: bytes.byteLength, uploaded: new Date("2026-08-20T12:00:00.000Z") };
        },
        async head(key) {
          return stored.has(key) ? { key } : null;
        },
        async delete(key) {
          if (deleteError) throw deleteError;
          deletes.push(key);
          stored.delete(key);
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

function deleteRequest(path, password = "correct-horse") {
  return new Request(`https://app.example.test/api/object/${path}`, {
    method: "DELETE",
    headers: password ? { authorization: `Bearer ${password}` } : {},
  });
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
  assert.match(payload.key, /^uploads\/\d{4}\/\d{2}\/[0-9a-f-]+-My-diagram-final.png$/);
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

test("rejects a delete without the private key", async () => {
  const { env, deletes } = environment({ objects: [STORED_KEY] });
  for (const password of [null, "wrong-horse"]) {
    const response = await worker.fetch(deleteRequest(STORED_KEY, password), env);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("www-authenticate"), 'Bearer realm="Boring Images"');
  }
  assert.deepEqual(deletes, []);
});

test("refuses deletes when no upload key is configured", async () => {
  const { env, deletes } = environment({ objects: [STORED_KEY] });
  delete env.UPLOAD_PASSWORD;
  const response = await worker.fetch(deleteRequest(STORED_KEY), env);

  assert.equal(response.status, 503);
  assert.deepEqual(deletes, []);
});

test("deletes an uploaded object from R2", async () => {
  const { env, deletes, stored } = environment({ objects: [STORED_KEY] });
  const response = await worker.fetch(deleteRequest(internals.encodeObjectKey(STORED_KEY)), env);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { deleted: true, key: STORED_KEY, existed: true });
  assert.deepEqual(deletes, [STORED_KEY]);
  assert.equal(stored.has(STORED_KEY), false);
});

test("accepts a key sent as one encoded path segment", async () => {
  const { env, deletes } = environment({ objects: [STORED_KEY] });
  const response = await worker.fetch(deleteRequest(encodeURIComponent(STORED_KEY)), env);

  assert.equal(response.status, 200);
  assert.deepEqual(deletes, [STORED_KEY]);
});

test("answers 200 for an object that is already gone, so retries are safe", async () => {
  const { env } = environment();
  const response = await worker.fetch(deleteRequest(STORED_KEY), env);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { deleted: true, key: STORED_KEY, existed: false });
});

test("only deletes keys this uploader could have created", async () => {
  const { env, deletes } = environment({ objects: ["other/thing.png"] });
  const badKeys = [
    "",
    "other/thing.png",
    "uploads/2026/12/not-a-uuid-file.png",
    "uploads/2026/12/3f2b8c1e-9a4d-4c6b-8e21-0b7d5f9a1c33-",
    "uploads/2026/12/../../other/thing.png",
    "uploads/2026/12/3f2b8c1e-9a4d-4c6b-8e21-0b7d5f9a1c33-a%2F..%2Fb.png",
    "uploads/2026/12/3f2b8c1e-9a4d-4c6b-8e21-0b7d5f9a1c33-bad%ZZ.png",
  ];
  for (const path of badKeys) {
    const response = await worker.fetch(deleteRequest(path), env);
    assert.equal(response.status, 400, path);
  }
  assert.deepEqual(deletes, []);
});

test("reports a failed R2 delete", async () => {
  const { env } = environment({ objects: [STORED_KEY], deleteError: new Error("R2 down") });
  const originalError = console.error;
  console.error = () => {};
  try {
    const response = await worker.fetch(deleteRequest(STORED_KEY), env);
    assert.equal(response.status, 502);
  } finally {
    console.error = originalError;
  }
});

test("deletes the key an upload returned", async () => {
  const { env, stored } = environment();
  const upload = await worker.fetch(
    new Request("https://app.example.test/api/upload", {
      method: "POST",
      headers: {
        authorization: "Bearer correct-horse",
        "content-type": "image/png",
        "x-file-name": encodeURIComponent("Screen shot ünïcode #1.png"),
      },
      body: "image bytes",
    }),
    env,
  );
  const { key, url } = await upload.json();
  assert.equal(stored.has(key), true);

  const objectPath = new URL(url).pathname.slice(1);
  const response = await worker.fetch(deleteRequest(objectPath), env);
  assert.equal(response.status, 200);
  assert.equal(stored.has(key), false);
});

test("leaves other methods on the object route unrouted", async () => {
  const { env, deletes } = environment({ objects: [STORED_KEY] });
  const response = await worker.fetch(
    new Request(`https://app.example.test/api/object/${STORED_KEY}`, {
      method: "GET",
      headers: { authorization: "Bearer correct-horse" },
    }),
    env,
  );
  assert.equal(response.status, 404);
  assert.deepEqual(deletes, []);
});

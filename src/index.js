const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

const OBJECT_ROUTE = "/api/object/";
// Matches the keys createObjectKey makes, so the upload key cannot delete anything else in the bucket.
const UPLOADED_KEY =
  /^uploads\/\d{4}\/\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[A-Za-z0-9._-]{1,120}$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/upload" && request.method === "POST") {
      return upload(request, env);
    }

    if (url.pathname.startsWith(OBJECT_ROUTE) && request.method === "DELETE") {
      return deleteObject(url.pathname.slice(OBJECT_ROUTE.length), request, env);
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ error: "Not found" }, 404);
    }

    return env.ASSETS.fetch(request);
  },
};

async function upload(request, env) {
  const denied = checkUploadKey(request, env);
  if (denied) return denied;

  if (!request.body) {
    return json({ error: "Choose a file to upload" }, 400);
  }

  const originalName = decodeFileName(request.headers.get("x-file-name"));
  if (!originalName) {
    return json({ error: "The file name is missing" }, 400);
  }

  const contentType = cleanContentType(request.headers.get("content-type"));
  const key = createObjectKey(originalName);

  try {
    const object = await env.FILES.put(key, request.body, {
      httpMetadata: {
        contentType,
        contentDisposition: contentDisposition(originalName),
        cacheControl: "public, max-age=31536000, immutable",
      },
      customMetadata: {
        originalName: originalName.slice(0, 1024),
      },
    });

    const publicUrl = `${env.PUBLIC_BUCKET_URL.replace(/\/$/, "")}/${encodeObjectKey(key)}`;
    return json(
      {
        url: publicUrl,
        key,
        name: originalName,
        size: object.size,
        uploadedAt: object.uploaded?.toISOString?.() ?? new Date().toISOString(),
      },
      201,
    );
  } catch (error) {
    console.error("R2 upload failed", error);
    return json({ error: "Cloudflare could not store this file. Please try again." }, 502);
  }
}

async function deleteObject(encodedKey, request, env) {
  const denied = checkUploadKey(request, env);
  if (denied) return denied;

  const key = decodeObjectKey(encodedKey);
  if (!UPLOADED_KEY.test(key)) {
    return json({ error: "That object key is not valid" }, 400);
  }

  try {
    const existing = await env.FILES.head(key);
    await env.FILES.delete(key);
    // Deleting an object that is already gone still succeeds, so callers can retry safely.
    return json({ deleted: true, key, existed: existing !== null }, 200);
  } catch (error) {
    console.error("R2 delete failed", error);
    return json({ error: "Cloudflare could not delete this file. Please try again." }, 502);
  }
}

function checkUploadKey(request, env) {
  if (!env.UPLOAD_PASSWORD) {
    return json({ error: "Upload access is not configured" }, 503);
  }

  const suppliedPassword = getBearerToken(request.headers.get("authorization"));
  if (!constantTimeEqual(suppliedPassword, env.UPLOAD_PASSWORD)) {
    return json({ error: "That upload key is not valid" }, 401, {
      "www-authenticate": 'Bearer realm="Boring Images"',
    });
  }

  return null;
}

function getBearerToken(header) {
  if (!header?.startsWith("Bearer ")) return "";
  return header.slice(7);
}

function constantTimeEqual(left, right) {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  const length = Math.max(a.length, b.length);
  let mismatch = a.length ^ b.length;

  for (let index = 0; index < length; index += 1) {
    mismatch |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }

  return mismatch === 0;
}

function decodeFileName(value) {
  if (!value || value.length > 4096) return "";

  try {
    return decodeURIComponent(value).replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 1024);
  } catch {
    return "";
  }
}

function cleanContentType(value) {
  if (!value || value.length > 200 || /[\r\n]/.test(value)) {
    return "application/octet-stream";
  }
  return value;
}

function createObjectKey(originalName) {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const safeName = originalName
    .normalize("NFKD")
    .replace(/[\\/]+/g, "-")
    .replace(/[^a-zA-Z0-9._ -]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 120) || "file";

  return `uploads/${year}/${month}/${crypto.randomUUID()}-${safeName}`;
}

function encodeObjectKey(key) {
  return key.split("/").map(encodeURIComponent).join("/");
}

// Accepts the key as it appears in the public URL (each segment encoded) or as one encoded segment.
function decodeObjectKey(path) {
  if (path.length > 1024) return "";

  try {
    return path.split("/").map(decodeURIComponent).join("/");
  } catch {
    return "";
  }
}

function contentDisposition(name) {
  const fallback = name.replace(/[^a-zA-Z0-9._ -]/g, "_").replace(/["\\]/g, "_").slice(0, 150) || "file";
  return `inline; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function json(body, status, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders },
  });
}

export const internals = {
  constantTimeEqual,
  createObjectKey,
  decodeFileName,
  decodeObjectKey,
  encodeObjectKey,
};

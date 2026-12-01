/**
 * GoodBlox GitHub-backed static server.
 *
 * Public site: https://goodblox.xyz.ci
 * Direct Render hostname: https://goodblox.onrender.com (returns 404)
 *
 * IMPORTANT: This app can show the fallback page when GitHub is unavailable
 * while this Render service is still running. If Render itself is stopped,
 * suspended, or has no healthy instances, this file cannot run. Use a separate
 * static fallback URL with Render Maintenance Mode for that situation.
 */

const express = require("express");
const compression = require("compression");
const helmet = require("helmet");

const app = express();
const PORT = process.env.PORT || 10000;

const GITHUB_OWNER = "rrealbaconepro-byte";
const GITHUB_REPO = "Goodblox";
const GITHUB_BRANCH = "main";
const RAW_BASE = `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/${GITHUB_BRANCH}/`;

const ALLOWED_HOSTS = new Set([
  "goodblox.xyz.ci",
  "www.goodblox.xyz.ci",
]);
const RENDER_HOST = "goodblox.onrender.com";

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 150;
const cache = new Map();
const inFlight = new Map();

const unavailablePage = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>503 Service Unavailable</title>
  <style>
    * { box-sizing: border-box; }
    html, body { min-height: 100%; }
    body {
      margin: 0;
      padding: 32px;
      display: grid;
      place-items: center;
      background: #f5f5f5;
      color: #222;
      font: 16px/1.5 Arial, Helvetica, sans-serif;
    }
    main {
      width: min(100%, 680px);
      padding: 30px;
      background: #fff;
      border: 1px solid #ddd;
      border-radius: 8px;
      box-shadow: 0 4px 18px rgba(0,0,0,.06);
    }
    h1 { margin: 0 0 12px; font-size: 28px; }
    p { margin: 0; color: #555; }
  </style>
</head>
<body>
  <main>
    <h1>503 Service Unavailable</h1>
    <p>No server is available to handle this request.</p>
  </main>
</body>
</html>`;

function sendUnavailable(res) {
  res.status(503);
  res.setHeader("Retry-After", "60");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.type("html");
  return res.send(unavailablePage);
}

app.disable("x-powered-by");
app.use(compression());
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));

// Only the custom domain is allowed to serve the GoodBlox website.
// The Render hostname deliberately behaves like a disabled/not-found domain.
app.use((req, res, next) => {
  const host = (req.hostname || "").toLowerCase();

  if (host === RENDER_HOST || host.endsWith(`.${RENDER_HOST}`)) {
    return res.status(404).type("text").send("404 - Not Found");
  }

  if (!ALLOWED_HOSTS.has(host)) {
    return res.status(404).type("text").send("404 - Not Found");
  }

  next();
});

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

function safeRepoPath(requestPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }

  decoded = decoded.replace(/^\/+/, "");
  if (
    decoded.includes("\\") ||
    decoded.includes("\0") ||
    decoded.split("/").some((part) => part === "." || part === ".." || part === ".git")
  ) {
    return null;
  }

  if (!decoded || decoded.endsWith("/")) decoded += "index.html";
  return decoded;
}

async function fetchRepoFile(repoPath) {
  const cached = cache.get(repoPath);
  if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) return cached;
  if (inFlight.has(repoPath)) return inFlight.get(repoPath);

  const pending = (async () => {
    const url = RAW_BASE + repoPath.split("/").map(encodeURIComponent).join("/");
    const upstream = await fetch(url, {
      headers: {
        "User-Agent": "GoodBlox-Static-Server",
        Accept: "*/*",
      },
      signal: AbortSignal.timeout(15000),
    });

    if (upstream.status === 404) {
      return { status: 404, body: null, contentType: "text/plain; charset=utf-8" };
    }

    if (!upstream.ok) {
      return { status: 503, body: null, contentType: "text/html; charset=utf-8" };
    }

    const result = {
      status: 200,
      body: Buffer.from(await upstream.arrayBuffer()),
      contentType: upstream.headers.get("content-type") || "application/octet-stream",
      savedAt: Date.now(),
    };

    cache.set(repoPath, result);
    while (cache.size > MAX_CACHE_ENTRIES) {
      cache.delete(cache.keys().next().value);
    }
    return result;
  })();

  inFlight.set(repoPath, pending);
  try {
    return await pending;
  } finally {
    inFlight.delete(repoPath);
  }
}

// Every page and asset path uses the same upstream/error handling.
app.get("*", async (req, res) => {
  const repoPath = safeRepoPath(req.path);
  if (!repoPath) return res.status(400).type("text").send("Invalid file path");

  try {
    const file = await fetchRepoFile(repoPath);

    if (file.status === 404) {
      return res.status(404).type("text").send("404 - Page not found");
    }
    if (file.status !== 200) return sendUnavailable(res);

    res.status(200);
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Cache-Control", "public, max-age=300");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.send(file.body);
  } catch (error) {
    console.error(`Failed to load ${repoPath}:`, error.message);
    return sendUnavailable(res);
  }
});

// A final error handler ensures unexpected request errors use the same page.
app.use((error, _req, res, _next) => {
  console.error("Unhandled request error:", error);
  if (res.headersSent) return res.end();
  return sendUnavailable(res);
});

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`GoodBlox server listening on port ${PORT}`);
  console.log(`Allowed public host: https://goodblox.xyz.ci`);
  console.log(`Render hostname blocked: https://${RENDER_HOST}`);
});

// Keep-alive settings recommended for Render's edge proxy.
server.keepAliveTimeout = 120000;
server.headersTimeout = 125000;

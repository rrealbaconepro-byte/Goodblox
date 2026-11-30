/**
 * Lightweight static server for the GoodBlox archive page.
 * Put this file beside your HTML file (named index.html).
 * Render will provide PORT automatically.
 */

const express = require("express");
const compression = require("compression");
const helmet = require("helmet");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;

// Compress text responses to reduce transfer size.
app.use(compression());

// Basic security headers. CSP is intentionally not forced here because the
// archived page may load legacy styles, images, and scripts from other hosts.
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);

// Simple health check for Render and uptime monitors.
app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

// Serve the page and its local assets.
// HTML is revalidated so updates appear quickly; other assets can be cached.
app.use(
  express.static(ROOT, {
    index: "index.html",
    etag: true,
    lastModified: true,
    maxAge: "1h",
    setHeaders(res, filePath) {
      if (path.extname(filePath).toLowerCase() === ".html") {
        res.setHeader("Cache-Control", "no-cache");
      } else {
        res.setHeader("Cache-Control", "public, max-age=3600");
      }
    },
  })
);

// Friendly 404 for missing files.
app.use((_req, res) => {
  res.status(404).type("text").send("404 - Page not found");
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server listening on port ${PORT}`);
});

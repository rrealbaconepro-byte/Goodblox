
/**
 * GoodBlox Multi-Domain Server
 * Main website: goodblox.xyz.ci
 * API: api.goodblox.xyz.ci
 */

const express = require("express");
const compression = require("compression");
const helmet = require("helmet");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;

app.use(compression());

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);

app.use(express.json({ limit: "1mb" }));

// Detect requested hostname
app.use((req, res, next) => {
  req.hostname = req.hostname.toLowerCase();
  next();
});

// Health check
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    domain: req.hostname
  });
});

// API subdomain
app.use((req, res, next) => {
  if (req.hostname === "api.goodblox.xyz.ci") {
    if (req.path === "/") {
      return res.json({
        name: "GoodBlox API",
        status: "online",
        version: "1.0.0"
      });
    }

    // Add your actual API endpoints above this fallback.
    return res.status(404).json({
      error: "API endpoint not found"
    });
  }

  next();
});

// Main website
app.use((req, res, next) => {
  if (
    req.hostname !== "goodblox.xyz.ci" &&
    req.hostname !== "www.goodblox.xyz.ci"
  ) {
    return res.status(404).send("Unknown domain");
  }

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
    }
  })(req, res, next);
});

// 404 handler
app.use((req, res) => {
  res.status(404).type("text").send("404 - Page not found");
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`GoodBlox server listening on port ${PORT}`);
});

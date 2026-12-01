/**
 * GoodBlox origin server for the Cloudflare Worker in worker.js.
 *
 * Normal requests: serves the real GoodBlox website and assets.
 * Missing files/routes: returns HTTP 404 so the Worker can replace that
 * response with the branded 503 fallback on goodblox.xyz.ci.
 *
 * IMPORTANT: The Worker must be deployed separately and proxy
 * goodblox.xyz.ci/* to https://goodblox.onrender.com.
 */

const express = require("express");
const compression = require("compression");
const helmet = require("helmet");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 10000;

const publicDirectory = path.join(__dirname, "public");
const siteDirectory = fs.existsSync(publicDirectory) && fs.statSync(publicDirectory).isDirectory()
  ? publicDirectory
  : __dirname;

const notFoundPage = `<!doctype html>
<html>
  <body>
    <h1>404 Not Found</h1>
    The requested page could not be found.
  </body>
</html>`;

app.disable("x-powered-by");
app.use(compression());
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));

// Never expose common private files from the project directory.
app.use((req, res, next) => {
  let requestedPath;
  try {
    requestedPath = decodeURIComponent(req.path);
  } catch {
    return res.status(400).send("Bad Request");
  }

  const blocked = /(^|\/)(?:\.env(?:\.|$)|\.git|node_modules)(?:\/|$)/i.test(requestedPath)
    || /^\/(?:server\.js|worker\.js|package(?:-lock)?\.json|render\.yaml)$/i.test(requestedPath);

  if (blocked) return res.status(404).type("html").send(notFoundPage);
  next();
});

// Serve the website and its assets. Put site files in ./public when possible.
app.use(express.static(siteDirectory, {
  index: ["index.html"],
  extensions: ["html"],
  dotfiles: "deny",
  fallthrough: true,
  redirect: true,
  setHeaders(res) {
    res.setHeader("Cache-Control", "public, max-age=300");
  },
}));

// The Worker converts this non-success response into the exact 503 fallback.
app.use((_req, res) => {
  res
    .status(404)
    .set("Cache-Control", "no-store")
    .type("html")
    .send(notFoundPage);
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`GoodBlox origin server listening on port ${PORT}`);
  console.log(`Serving website files from: ${siteDirectory}`);
});

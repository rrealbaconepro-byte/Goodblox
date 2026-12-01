/**
 * GoodBlox maintenance / unavailable page.
 *
 * Every request that reaches this Express service receives the same 503 HTML
 * page, regardless of hostname, URL path, or HTTP method.
 *
 * Note: this cannot run if Render itself is stopped, unreachable, or has no
 * healthy instances. In that case the fallback must be hosted separately
 * (for example, on a static hosting provider or an edge/CDN error page).
 */

const express = require("express");
const compression = require("compression");
const helmet = require("helmet");

const app = express();
const PORT = process.env.PORT || 10000;

const unavailablePage = `<!doctype html>
<html>
  <body>
    <h1>503 Service Unavailable</h1>
    No server is available to handle this request.
  </body>
</html>`;

app.disable("x-powered-by");
app.use(compression());
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));

// Catch every request so all visitors and all routes receive the exact page.
app.use((_req, res) => {
  res.status(503);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Retry-After", "60");
  res.send(unavailablePage);
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`GoodBlox 503 page server listening on port ${PORT}`);
});

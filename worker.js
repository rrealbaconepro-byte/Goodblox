const ORIGIN = "https://goodblox.onrender.com";

const FALLBACK_HTML = `<!doctype html>
<html>
  <body>
    <h1>503 Service Unavailable</h1>
    No server is available to handle this request.
  </body>
</html>`;

export default {
  async fetch(request) {
    const incomingUrl = new URL(request.url);
    const originUrl = new URL(ORIGIN);
    originUrl.pathname = incomingUrl.pathname;
    originUrl.search = incomingUrl.search;

    try {
      const upstreamRequest = new Request(originUrl.toString(), request);
      const upstreamResponse = await fetch(upstreamRequest, {
        redirect: "follow"
      });

      // Replace any HTTP error response (including 404 and 5xx) with the fallback.
      if (!upstreamResponse.ok) {
        return new Response(FALLBACK_HTML, {
          status: 503,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store, no-cache, must-revalidate",
            "retry-after": "60"
          }
        });
      }

      // A successful response is passed through as the real GoodBlox website.
      return upstreamResponse;
    } catch (_error) {
      // DNS, connection, timeout, or other fetch failures.
      return new Response(FALLBACK_HTML, {
        status: 503,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store, no-cache, must-revalidate",
          "retry-after": "60"
        }
      });
    }
  }
};

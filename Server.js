
const express = require("express");
const helmet = require("helmet");
const compression = require("compression");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");

const app = express();

const PORT = process.env.PORT || 10000;
const ADMIN_USERNAME = process.env.ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

// Set STATE_FILE to a path on a Render persistent disk if desired.
const STATE_FILE = process.env.STATE_FILE ||
  path.join(__dirname, "maintenance-state.json");

if (!ADMIN_USERNAME || !ADMIN_PASSWORD) {
  console.error("Missing ADMIN_USERNAME or ADMIN_PASSWORD.");
  process.exit(1);
}

app.disable("x-powered-by");
app.use(compression());
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.urlencoded({ extended: false, limit: "10kb" }));

// ----------------------------
// Maintenance state
// ----------------------------

function loadMaintenanceState() {
  try {
    const data = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    return data.disabled === true;
  } catch {
    return false;
  }
}

let siteDisabled = loadMaintenanceState();

function saveMaintenanceState() {
  const temporaryFile = STATE_FILE + ".tmp";

  fs.writeFileSync(
    temporaryFile,
    JSON.stringify({ disabled: siteDisabled }, null, 2),
    "utf8"
  );

  fs.renameSync(temporaryFile, STATE_FILE);
}

// ----------------------------
// Security
// ----------------------------

let csrfToken = crypto.randomBytes(32).toString("hex");

const maintenancePage = `<!doctype html>
<html>
  <body>
    <h1>503 Service Unavailable</h1>
    No server is available to handle this request.
  </body>
</html>`;

function safeEqual(a, b) {
  const first = Buffer.from(String(a));
  const second = Buffer.from(String(b));

  return first.length === second.length &&
    crypto.timingSafeEqual(first, second);
}

function requireAdmin(req, res, next) {
  res.setHeader("Cache-Control", "no-store");

  const header = req.headers.authorization || "";
  const [scheme, encoded] = header.split(" ");

  if (scheme !== "Basic" || !encoded) {
    res.setHeader(
      "WWW-Authenticate",
      'Basic realm="GoodBlox Admin"'
    );

    return res.status(401).send("Administrator authentication required.");
  }

  let decoded;

  try {
    decoded = Buffer.from(encoded, "base64").toString("utf8");
  } catch {
    return res.status(401).send("Invalid authentication.");
  }

  const separator = decoded.indexOf(":");

  if (separator < 0) {
    return res.status(401).send("Invalid authentication.");
  }

  const username = decoded.slice(0, separator);
  const password = decoded.slice(separator + 1);

  if (
    !safeEqual(username, ADMIN_USERNAME) ||
    !safeEqual(password, ADMIN_PASSWORD)
  ) {
    return res.status(401).send("Invalid username or password.");
  }

  next();
}

// ----------------------------
// Admin page
// ----------------------------

function adminPage(message = "") {
  const action = siteDisabled ? "enable" : "disable";

  const button = siteDisabled
    ? "Enable website"
    : "Disable website";

  const status = siteDisabled
    ? "DISABLED"
    : "ENABLED";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">

  <title>GoodBlox Administration</title>

  <style>
    * { box-sizing: border-box; }

    body {
      font-family: Arial, sans-serif;
      background: #10131b;
      color: white;
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 20px;
    }

    main {
      width: 100%;
      max-width: 460px;
      background: #1b2030;
      padding: 30px;
      border-radius: 14px;
      box-shadow: 0 15px 50px #0005;
    }

    h1 { margin-top: 0; }

    .status {
      padding: 14px;
      background: #292f40;
      border-radius: 9px;
      margin: 22px 0;
      font-weight: bold;
    }

    button {
      width: 100%;
      padding: 15px;
      border: 0;
      border-radius: 9px;
      background: #2674ed;
      color: white;
      font-size: 16px;
      font-weight: bold;
      cursor: pointer;
    }

    button:hover { filter: brightness(1.12); }

    .message { color: #b8caff; }
  </style>
</head>

<body>
  <main>
    <h1>GoodBlox Admin</h1>

    <p>Website maintenance controls</p>

    <div class="status">
      Website status: ${status}
    </div>

    ${message ? `<p class="message">${message}</p>` : ""}

    <form method="POST" action="/admin/${action}">
      <input
        type="hidden"
        name="csrf"
        value="${csrfToken}"
      >

      <button type="submit">
        ${button}
      </button>
    </form>
  </main>
</body>
</html>`;
}

app.get("/admin", requireAdmin, (req, res) => {
  res.type("html").send(adminPage());
});

// ----------------------------
// Disable website
// ----------------------------

app.post("/admin/disable", requireAdmin, (req, res) => {
  if (!safeEqual(req.body.csrf || "", csrfToken)) {
    return res.status(403).send("Invalid security token.");
  }

  siteDisabled = true;
  saveMaintenanceState();

  csrfToken = crypto.randomBytes(32).toString("hex");

  res.redirect(303, "/admin");
});

// ----------------------------
// Enable website
// ----------------------------

app.post("/admin/enable", requireAdmin, (req, res) => {
  if (!safeEqual(req.body.csrf || "", csrfToken)) {
    return res.status(403).send("Invalid security token.");
  }

  siteDisabled = false;
  saveMaintenanceState();

  csrfToken = crypto.randomBytes(32).toString("hex");

  res.redirect(303, "/admin");
});

// ----------------------------
// Public website maintenance
// ----------------------------

// This must stay AFTER all admin routes.
app.use((req, res, next) => {
  if (siteDisabled) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(503).type("html").send(maintenancePage);
  }

  next();
});

// ----------------------------
// Private file protection
// ----------------------------

app.use((req, res, next) => {
  const blocked = [
    "/.git",
    "/.env",
    "/node_modules",
    "/server.js",
    "/maintenance-state.json",
    "/package.json",
    "/package-lock.json"
  ];

  if (blocked.some(item =>
    req.path === item || req.path.startsWith(item + "/")
  )) {
    return res.sendStatus(404);
  }

  next();
});

// ----------------------------
// Serve existing website
// ----------------------------

const publicDir = fs.existsSync(path.join(__dirname, "public"))
  ? path.join(__dirname, "public")
  : __dirname;

app.use(express.static(publicDir, {
  index: ["index.html"],
  dotfiles: "deny",
  etag: true,
  maxAge: "1h"
}));

app.use((req, res) => {
  res.status(404).send("Page not found.");
});

// ----------------------------
// Start server
// ----------------------------

app.listen(PORT, "0.0.0.0", () => {
  console.log("GoodBlox server started on port " + PORT);
  console.log("Website status: " +
    (siteDisabled ? "DISABLED" : "ENABLED"));
});

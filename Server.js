const express = require("express");
const helmet = require("helmet");
const compression = require("compression");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const admin = require("firebase-admin");
const nodemailer = require("nodemailer");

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
app.use(express.json({ limit: "10kb" }));

// ----------------------------
// Firebase Admin + Gmail setup
// ----------------------------

let firebaseReady = false;

try {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured.");
  }

  const serviceAccount = JSON.parse(
    process.env.FIREBASE_SERVICE_ACCOUNT
  );

  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
  });

  firebaseReady = true;
  console.log("Firebase Admin connected.");
} catch (error) {
  console.error("Firebase Admin is not ready:", error.message);
}

const gmailReady = Boolean(
  process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD
);

const mailer = gmailReady
  ? nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD
      }
    })
  : null;

// Basic per-account cooldown for verification email requests.
const verificationCooldown = new Map();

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

// This must stay AFTER all admin routes and BEFORE public API/static routes.
app.use((req, res, next) => {
  if (siteDisabled) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(503).type("html").send(maintenancePage);
  }

  next();
});

// ----------------------------
// Firebase email verification
// ----------------------------

app.post("/api/send-verification", async (req, res) => {
  try {
    if (!firebaseReady || !gmailReady || !mailer) {
      return res.status(503).json({
        error: "Email verification is not configured on the server."
      });
    }

    const authorization = req.headers.authorization || "";
    const idToken = authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";

    if (!idToken) {
      return res.status(401).json({
        error: "Authentication required."
      });
    }

    const decoded = await admin.auth().verifyIdToken(idToken, true);
    const user = await admin.auth().getUser(decoded.uid);

    if (!user.email || user.email.endsWith("@goodblox.local")) {
      return res.status(400).json({
        error: "A real email address is required."
      });
    }

    if (user.emailVerified) {
      return res.json({
        success: true,
        message: "Your email is already verified."
      });
    }

    const lastSent = verificationCooldown.get(user.uid) || 0;

    if (Date.now() - lastSent < 60000) {
      return res.status(429).json({
        error: "Please wait one minute before requesting another email."
      });
    }

    const verificationLink =
      await admin.auth().generateEmailVerificationLink(user.email, {
        url: "https://goodblox.xyz.ci/Login/Default.html"
      });

    await mailer.sendMail({
      from: `"GoodBlox" <${process.env.GMAIL_USER}>`,
      to: user.email,
      subject: "Verify your GoodBlox account",
      text:
        "Welcome to GoodBlox!\n\n" +
        "Click this link to verify your email address:\n\n" +
        verificationLink +
        "\n\nIf you did not create this account, you can ignore this email.",
      html: `
        <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#222">
          <h2>Welcome to GoodBlox!</h2>
          <p>Please verify your email address to finish setting up your account.</p>
          <p>
            <a href="${verificationLink}"
               style="display:inline-block;background:#f5cd2f;padding:12px 20px;
               color:#000;text-decoration:none;font-weight:bold;border:1px solid #333">
              Verify my email
            </a>
          </p>
          <p>If the button does not work, copy and paste this link into your browser:</p>
          <p style="word-break:break-all">${verificationLink}</p>
          <p>If you did not create this account, ignore this email.</p>
        </div>
      `
    });

    verificationCooldown.set(user.uid, Date.now());

    return res.json({
      success: true,
      message: "Verification email sent."
    });
  } catch (error) {
    console.error("Verification email error:", error);

    return res.status(500).json({
      error: "Could not send the verification email. Please try again later."
    });
  }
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
  maxAge: 0,
  setHeaders: (res) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  }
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

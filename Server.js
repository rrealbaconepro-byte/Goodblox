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
const STATE_FILE = process.env.STATE_FILE || path.join(__dirname, "maintenance-state.json");

if (!ADMIN_USERNAME || !ADMIN_PASSWORD) {
  console.error("Missing ADMIN_USERNAME or ADMIN_PASSWORD.");
  process.exit(1);
}

app.disable("x-powered-by");
app.use(compression());
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.urlencoded({ extended: false, limit: "10kb" }));
app.use(express.json({ limit: "10kb" }));

// Firebase Admin
let firebaseReady = false;
try {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT is missing.");
  }
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  firebaseReady = true;
  console.log("Firebase Admin initialized.");
} catch (error) {
  console.error("Firebase Admin setup failed:", error.message);
}

// Gmail SMTP
let mailer = null;
if (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) {
  mailer = nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.GMAIL_USER,
      pass: process.env.GMAIL_APP_PASSWORD.replace(/\s/g, "")
    }
  });
  mailer.verify()
    .then(() => console.log("Gmail SMTP connection ready."))
    .catch(error => console.error("Gmail SMTP connection failed:", error.message));
} else {
  console.error("GMAIL_USER or GMAIL_APP_PASSWORD is missing.");
}

// Maintenance state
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
  fs.writeFileSync(temporaryFile, JSON.stringify({ disabled: siteDisabled }, null, 2), "utf8");
  fs.renameSync(temporaryFile, STATE_FILE);
}

// Security helpers
let csrfToken = crypto.randomBytes(32).toString("hex");
const maintenancePage = `<!doctype html>
<html><body><h1>503 Service Unavailable</h1>
No server is available to handle this request.</body></html>`;

function safeEqual(a, b) {
  const first = Buffer.from(String(a));
  const second = Buffer.from(String(b));
  return first.length === second.length && crypto.timingSafeEqual(first, second);
}

function requireAdmin(req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  const header = req.headers.authorization || "";
  const [scheme, encoded] = header.split(" ");
  if (scheme !== "Basic" || !encoded) {
    res.setHeader("WWW-Authenticate", 'Basic realm="GoodBlox Admin"');
    return res.status(401).send("Administrator authentication required.");
  }

  let decoded;
  try {
    decoded = Buffer.from(encoded, "base64").toString("utf8");
  } catch {
    return res.status(401).send("Invalid authentication.");
  }

  const separator = decoded.indexOf(":");
  if (separator < 0) return res.status(401).send("Invalid authentication.");

  const username = decoded.slice(0, separator);
  const password = decoded.slice(separator + 1);
  if (!safeEqual(username, ADMIN_USERNAME) || !safeEqual(password, ADMIN_PASSWORD)) {
    return res.status(401).send("Invalid username or password.");
  }
  next();
}

// Admin page
function adminPage(message = "") {
  const action = siteDisabled ? "enable" : "disable";
  const button = siteDisabled ? "Enable website" : "Disable website";
  const status = siteDisabled ? "DISABLED" : "ENABLED";
  const safeMessage = String(message).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GoodBlox Administration</title>
<style>
*{box-sizing:border-box}body{font-family:Arial,sans-serif;background:#10131b;color:white;margin:0;min-height:100vh;display:grid;place-items:center;padding:20px}
main{width:100%;max-width:460px;background:#1b2030;padding:30px;border-radius:14px;box-shadow:0 15px 50px #0005}
h1{margin-top:0}.status{padding:14px;background:#292f40;border-radius:9px;margin:22px 0;font-weight:bold}
button{width:100%;padding:15px;border:0;border-radius:9px;background:#2674ed;color:white;font-size:16px;font-weight:bold;cursor:pointer}
.message{color:#b8caff}
</style></head><body><main><h1>GoodBlox Admin</h1>
<p>Website maintenance controls</p><div class="status">Website status: ${status}</div>
${safeMessage ? `<p class="message">${safeMessage}</p>` : ""}
<form method="POST" action="/admin/${action}">
<input type="hidden" name="csrf" value="${csrfToken}">
<button type="submit">${button}</button></form></main></body></html>`;
}

app.get("/admin", requireAdmin, (req, res) => res.type("html").send(adminPage()));

app.post("/admin/disable", requireAdmin, (req, res) => {
  if (!safeEqual(req.body.csrf || "", csrfToken)) return res.status(403).send("Invalid security token.");
  siteDisabled = true;
  saveMaintenanceState();
  csrfToken = crypto.randomBytes(32).toString("hex");
  res.redirect(303, "/admin");
});

app.post("/admin/enable", requireAdmin, (req, res) => {
  if (!safeEqual(req.body.csrf || "", csrfToken)) return res.status(403).send("Invalid security token.");
  siteDisabled = false;
  saveMaintenanceState();
  csrfToken = crypto.randomBytes(32).toString("hex");
  res.redirect(303, "/admin");
});

// Maintenance middleware stays after admin routes.
app.use((req, res, next) => {
  if (siteDisabled) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(503).type("html").send(maintenancePage);
  }
  next();
});

// Email verification endpoint
const verificationCooldown = new Map();

app.post("/api/send-verification", async (req, res) => {
  try {
    if (!firebaseReady || !mailer) {
      return res.status(503).json({ error: "Email service is not configured on the server." });
    }

    const authorization = req.headers.authorization || "";
    const idToken = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
    if (!idToken) {
      return res.status(401).json({ error: "Your signup session is missing. Please try signing up again." });
    }

    const decoded = await admin.auth().verifyIdToken(idToken);
    const user = await admin.auth().getUser(decoded.uid);

    if (!user.email || user.email.endsWith("@goodblox.local")) {
      return res.status(400).json({ error: "A real email address is required." });
    }
    if (user.emailVerified) {
      return res.json({ success: true, message: "This email address is already verified." });
    }

    const now = Date.now();
    const lastSent = verificationCooldown.get(user.uid) || 0;
    if (now - lastSent < 60000) {
      return res.status(429).json({ error: "Please wait one minute before requesting another verification email." });
    }

    const verificationLink = await admin.auth().generateEmailVerificationLink(user.email, {
      url: "https://goodblox.xyz.ci/Login/Default.html"
    });

    await mailer.sendMail({
      from: `"GoodBlox" <${process.env.GMAIL_USER}>`,
      to: user.email,
      subject: "Verify your GoodBlox account",
      text: `Welcome to GoodBlox!\n\nVerify your email address here:\n\n${verificationLink}\n\nIf you did not create this account, ignore this email.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px;color:#222">
<h2>Welcome to GoodBlox!</h2><p>Click below to verify your email address.</p>
<p style="margin:28px 0"><a href="${verificationLink}" style="display:inline-block;background:#f5cd2f;color:#000;padding:13px 22px;text-decoration:none;font-weight:bold;border:1px solid #333">Verify my email</a></p>
<p>If you did not create this account, ignore this email.</p></div>`
    });

    verificationCooldown.set(user.uid, now);
    return res.json({ success: true, message: "Verification email sent." });
  } catch (error) {
    console.error("Verification email error:", error);
    return res.status(500).json({ error: "Could not send the verification email. Check the Render logs." });
  }
});

// Username-based password reset. Always returns the same public response,
// so this endpoint does not confirm whether a username or email exists.
const resetRequestsByIp = new Map();
const resetRequestsByName = new Map();
const RESET_WINDOW_MS = 15 * 60 * 1000;
const RESET_MAX_PER_IP = 8;
const RESET_MAX_PER_NAME = 3;

function isRateLimited(map, key, max) {
  const now = Date.now();
  const recent = (map.get(key) || []).filter(time => now - time < RESET_WINDOW_MS);
  if (recent.length >= max) {
    map.set(key, recent);
    return true;
  }
  recent.push(now);
  map.set(key, recent);
  return false;
}

app.post("/api/request-password-reset", async (req, res) => {
  const genericResponse = {
    success: true,
    message: "If the username matches an account with an email address, a password-reset link will be sent."
  };

  try {
    if (!firebaseReady || !mailer) {
      return res.status(503).json({ error: "Password reset email service is not configured." });
    }

    const username = String(req.body.username || "").trim();
    if (!/^[A-Za-z0-9]{3,20}$/.test(username)) {
      return res.json(genericResponse);
    }

    const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown")
      .split(",")[0].trim();

    if (isRateLimited(resetRequestsByIp, ip, RESET_MAX_PER_IP) ||
        isRateLimited(resetRequestsByName, username.toLowerCase(), RESET_MAX_PER_NAME)) {
      return res.status(429).json({ error: "Too many reset requests. Please try again later." });
    }

    const snapshot = await admin.firestore()
      .collection("users")
      .where("characterName", "==", username)
      .limit(2)
      .get();

    // Do not disclose whether the username exists.
    if (snapshot.size !== 1) return res.json(genericResponse);

    const profile = snapshot.docs[0].data();
    const uid = profile.uid || snapshot.docs[0].id;
    const account = await admin.auth().getUser(uid);

    if (!account.email || account.email.endsWith("@goodblox.local")) {
      return res.json(genericResponse);
    }

    // Firebase creates a one-time password reset code. We place that code
    // into our own reset page so the user can choose the new password there.
    const firebaseLink = await admin.auth().generatePasswordResetLink(account.email);
    const firebaseUrl = new URL(firebaseLink);
    const oobCode = firebaseUrl.searchParams.get("oobCode");

    if (!oobCode) throw new Error("Firebase did not return a password reset code.");

    const customResetUrl = new URL("https://goodblox.xyz.ci/Login/ResetPassword.html");
    customResetUrl.searchParams.set("mode", "resetPassword");
    customResetUrl.searchParams.set("oobCode", oobCode);

    await mailer.sendMail({
      from: `"GoodBlox" <${process.env.GMAIL_USER}>`,
      to: account.email,
      subject: "Reset your GoodBlox password",
      text: `A password reset was requested for your GoodBlox account.\n\nChoose a new password here:\n${customResetUrl.toString()}\n\nIf you did not request this, you can ignore this email.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px;color:#222">
<h2>Reset your GoodBlox password</h2>
<p>A password reset was requested for your account.</p>
<p style="margin:28px 0"><a href="${customResetUrl.toString()}" style="display:inline-block;background:#f5cd2f;color:#000;padding:13px 22px;text-decoration:none;font-weight:bold;border:1px solid #333">Choose a new password</a></p>
<p>If you did not request this, you can ignore this email.</p></div>`
    });

    return res.json(genericResponse);
  } catch (error) {
    console.error("Password reset request error:", error);
    // Keep the response generic to avoid leaking account information.
    return res.json(genericResponse);
  }
});

// Private file protection
app.use((req, res, next) => {
  const blocked = [
    "/.git", "/.env", "/node_modules", "/server.js", "/Server.js",
    "/maintenance-state.json", "/package.json", "/package-lock.json"
  ];
  if (blocked.some(item => req.path === item || req.path.startsWith(item + "/"))) {
    return res.sendStatus(404);
  }
  next();
});

// Serve website files
const publicDir = fs.existsSync(path.join(__dirname, "public"))
  ? path.join(__dirname, "public")
  : __dirname;

app.use(express.static(publicDir, {
  index: ["index.html"],
  dotfiles: "deny",
  etag: true,
  maxAge: 0,
  setHeaders: res => res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate")
}));

app.use((req, res) => res.status(404).send("Page not found."));

app.listen(PORT, "0.0.0.0", () => {
  console.log("GoodBlox server started on port " + PORT);
  console.log("Website status: " + (siteDisabled ? "DISABLED" : "ENABLED"));
});

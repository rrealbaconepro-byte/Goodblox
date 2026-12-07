import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyASPTQnqzLceSVjwJcJnQ6b7xglcTMf9v4",
  authDomain: "goodblox-7f743.firebaseapp.com",
  projectId: "goodblox-7f743",
  storageBucket: "goodblox-7f743.firebasestorage.app",
  messagingSenderId: "169203662686",
  appId: "1:169203662686:web:652be6d99dcc89cfc299cf",
  measurementId: "G-3TBS3REELE"
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const GAME_API = "https://play.goodblox.xyz.ci";
const GAME_CLIENT = "https://play.goodblox.xyz.ci/web/";
const DEFAULT_THUMBNAIL = "/game-default.jpg";

let currentUser = null;
let games = [];

function setAuthUI(user) {
  currentUser = user || null;
  document.querySelectorAll(".auth-state-guest").forEach(el => el.style.display = user ? "none" : "inline");
  document.querySelectorAll(".auth-state-user").forEach(el => el.style.display = user ? "inline" : "none");
  const name = document.getElementById("usernameDisplay");
  if (name) name.textContent = user?.displayName || user?.email?.split("@")[0] || "Player";
  const admin = document.getElementById("AdminBtn");
  if (admin) admin.style.display = (name?.textContent === "GoodBlox") ? "inline" : "none";
  const uploadButton = document.getElementById("uploadGameButton");
  const uploadSignIn = document.getElementById("uploadSignIn");
  if (uploadButton) uploadButton.disabled = !user;
  if (uploadSignIn) uploadSignIn.textContent = user ? `Signed in as ${user.displayName || user.email?.split("@")[0] || "GoodBlox user"}.` : "Sign in to upload a game.";
  document.documentElement.style.visibility = "visible";
}

onAuthStateChanged(auth, setAuthUI);

document.addEventListener("click", async event => {
  const logout = event.target.closest("#logoutBtn");
  if (logout) {
    event.preventDefault();
    try { await signOut(auth); } catch (error) { alert("Could not log out. Please try again."); }
  }
});

function normaliseGame(raw) {
  const id = raw.id ?? raw.gameId ?? raw.placeId;
  if (id == null) return null;
  const builtIn = raw.builtIn === true || raw.isBuiltIn === true || raw.source === "builtin";
  return {
    id: String(id),
    name: String(raw.name || raw.title || "Untitled Game"),
    description: String(raw.description || ""),
    owner: builtIn ? "GoodBlox" : String(raw.ownerName || raw.creatorName || raw.owner || raw.creator || "Community Creator"),
    image: String(raw.thumbnailUrl || raw.thumbnail || raw.imageUrl || raw.image || DEFAULT_THUMBNAIL),
    plays: Number(raw.plays ?? raw.playCount ?? raw.visits ?? 0) || 0,
    updated: raw.updatedAt || raw.updated || raw.lastUpdated || raw.createdAt || 0,
    private: raw.private === true || raw.visibility === "private"
  };
}

function imageUrl(value) {
  if (!value || value === "null" || value === "undefined") return DEFAULT_THUMBNAIL;
  try {
    const url = new URL(value, location.origin);
    if (url.protocol !== "https:" && url.origin !== location.origin) return DEFAULT_THUMBNAIL;
    return url.href;
  } catch { return DEFAULT_THUMBNAIL; }
}

function card(game) {
  const link = document.createElement("a");
  link.className = "game-card";
  link.href = `/Place.html?id=${encodeURIComponent(game.id)}`;
  link.dataset.gameId = game.id;
  const img = document.createElement("img");
  img.src = imageUrl(game.image);
  img.alt = `${game.name} thumbnail`;
  img.loading = "lazy";
  img.onerror = () => { img.onerror = null; img.src = DEFAULT_THUMBNAIL; };
  const title = document.createElement("span");
  title.className = "game-name";
  title.textContent = game.name;
  const meta = document.createElement("span");
  meta.className = "game-meta";
  meta.textContent = `By ${game.owner} · ${game.plays.toLocaleString()} plays`;
  link.append(img, title, meta);
  return link;
}

function renderGrid(id, list, emptyText) {
  const el = document.getElementById(id);
  if (!el) return;
  el.replaceChildren();
  if (!list.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = emptyText;
    el.append(empty);
    return;
  }
  list.forEach(game => el.append(card(game)));
}

function timestamp(value) {
  if (!value) return 0;
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const n = Number(value); return n < 1e12 ? n * 1000 : n;
  }
  if (typeof value === "object" && value.seconds) return value.seconds * 1000;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function loadGames() {
  const status = document.getElementById("gamesStatus");
  try {
    const response = await fetch(`${GAME_API}/api/games`, { credentials: "include" });
    if (!response.ok) throw new Error(`Game catalogue returned ${response.status}`);
    const payload = await response.json();
    const rows = Array.isArray(payload) ? payload : (payload.games || payload.items || []);
    games = rows.map(normaliseGame).filter(Boolean).filter(game => !game.private);
    const popular = [...games].sort((a,b) => b.plays - a.plays).slice(0, 6);
    const recent = [...games].sort((a,b) => timestamp(b.updated) - timestamp(a.updated)).slice(0, 6);
    renderGrid("popularGames", popular, "No public games have been played yet.");
    renderGrid("updatedGames", recent, "No recently updated games yet.");
    renderGrid("allGames", games, "No public games yet. Be the first to publish one!");
    if (status) status.textContent = `${games.length} public game${games.length === 1 ? "" : "s"} available`;
  } catch (error) {
    console.error("[GoodBlox] Could not load games:", error);
    renderGrid("popularGames", [], "The game catalogue is temporarily unavailable.");
    renderGrid("updatedGames", [], "The game catalogue is temporarily unavailable.");
    renderGrid("allGames", [], "Could not load games. Please try again later.");
    if (status) status.textContent = "Could not connect to the game server.";
  }
}

async function launchGame(game) {
  const status = document.getElementById("gamesStatus");
  if (status) status.textContent = `Opening ${game.name}...`;
  try {
    // Exchange the signed-in website Firebase identity for the game-client session.
    // The game server must allow credentialed CORS from https://goodblox.xyz.ci
    // and set its HttpOnly session cookie for Domain=.goodblox.xyz.ci.
    if (currentUser) {
      const idToken = await currentUser.getIdToken();
      const sessionResponse = await fetch(`${GAME_API}/api/auth/session`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken })
      });
      if (!sessionResponse.ok) throw new Error("Could not establish the game-client login session.");
    } else {
      // Guests may enter games without an account session if the game client supports guest mode.
    }
    location.href = `${GAME_CLIENT}?game=${encodeURIComponent(game.id)}`;
  } catch (error) {
    console.error("[GoodBlox] Game launch failed:", error);
    if (status) status.textContent = `${error.message} Please sign in again or try later.`;
  }
}


const uploadButton = document.getElementById("uploadGameButton");
uploadButton?.addEventListener("click", async () => {
  const status = document.getElementById("gameUploadStatus");
  const fileInput = document.getElementById("uploadGameFile");
  const titleInput = document.getElementById("uploadGameTitle");
  const file = fileInput?.files?.[0];
  if (!currentUser) { if (status) status.textContent = "Please sign in before uploading."; return; }
  if (!file) { if (status) status.textContent = "Choose an .rbxlx or .xml place file first."; return; }
  if (file.size < 16 || file.size > 32 * 1024 * 1024) { if (status) status.textContent = "The file must be between 16 bytes and 32 MB."; return; }
  if (!/\.(rbxlx|xml)$/i.test(file.name)) { if (status) status.textContent = "Only XML .rbxlx or .xml files are supported. Binary .rbxl is not available yet."; return; }
  const body = new FormData();
  body.append("game", file, file.name);
  body.append("title", titleInput?.value?.trim() || file.name.replace(/\.(rbxlx|xml)$/i, ""));
  uploadButton.disabled = true;
  if (status) status.textContent = "Uploading to Firebase…";
  try {
    const token = await currentUser.getIdToken(true);
    const response = await fetch(`${GAME_API}/api/games`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Upload failed (${response.status}).`);
    if (status) status.textContent = `“${payload.title || "Your game"}” was uploaded and added to the Games page!`;
    fileInput.value = "";
    if (titleInput) titleInput.value = "";
    await loadGames();
    document.getElementById("all-games")?.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    console.error("[GoodBlox] Game upload failed:", error);
    if (status) status.textContent = error.message || "Could not upload the game. Please try again.";
  } finally {
    uploadButton.disabled = !currentUser;
  }
});

document.getElementById("ChangeCharacter")?.addEventListener("click", () => {
  location.href = currentUser ? "/Character.html" : "/Login/Default.html?returnUrl=%2FCharacter.html";
});

loadGames();

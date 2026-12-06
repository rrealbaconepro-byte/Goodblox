import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyASPTQnqzLceSVjwJcJnQ6b7xglcTMf9v4",
  authDomain: "goodblox-7f743.firebaseapp.com",
  projectId: "goodblox-7f743",
  storageBucket: "goodblox-7f743.firebasestorage.app",
  messagingSenderId: "169203662686",
  appId: "1:169203662686:web:652be6d99dcc89cfc299cf"
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const API = "https://play.goodblox.xyz.ci";
const CLIENT = "https://play.goodblox.xyz.ci/web/";
const DEFAULT_THUMBNAIL = "/game-default.jpg";
const gameId = new URLSearchParams(location.search).get("id");
const $ = id => document.getElementById(id);
const BRICK = {
  1:"#f2f3f2",18:"#cc8e68",21:"#c4281b",23:"#0d69ab",24:"#f5cd2f",26:"#1b2a34",
  27:"#6d6e6c",28:"#287f46",37:"#4b974a",45:"#b4d2e3",102:"#6e99c9",105:"#e29b3f",
  106:"#da8540",110:"#435493",119:"#a4bd46",123:"#d36f4c",154:"#7b2e2f",
  192:"#694027",194:"#a3a2a4",195:"#4667a4",208:"#e5e4de",217:"#7c5c45",221:"#cd6298",226:"#fdea8c"
};

let game = null;
let user = null;
let servers = [];
let serverPoll = null;

function status(message) {
  $("ServerStatus").textContent = String(message || "");
}
function ownerStatus(message) {
  $("OwnerStatus").textContent = String(message || "");
}
function safeImage(value) {
  try {
    const url = new URL(value || DEFAULT_THUMBNAIL, location.origin);
    if (url.protocol === "https:" || url.origin === location.origin) return url.href;
  } catch (_) {}
  return DEFAULT_THUMBNAIL;
}
function colorFor(id, fallback) {
  return BRICK[Number(id)] || fallback;
}
function makePlayerAvatar(player) {
  const avatar = document.createElement("span");
  avatar.className = "ServerAvatar";
  const head = document.createElement("i");
  head.className = "ServerAvatarHead";
  const body = document.createElement("i");
  body.className = "ServerAvatarBody";
  const colors = player.avatar?.colors || {};
  head.style.background = colorFor(colors.head, "#f2f3f2");
  body.style.background = colorFor(colors.torso, "#1b2a34");
  if (player.avatar?.face) head.style.backgroundImage = `url("${API}/web/${player.avatar.face}")`;
  if (player.avatar?.tshirt) body.style.backgroundImage = `url("${API}/web/${player.avatar.tshirt}")`;
  head.style.backgroundSize = body.style.backgroundSize = "cover";
  avatar.append(head, body);
  return avatar;
}
async function establishSharedSession() {
  const check = await fetch(API + "/api/auth/me", {
    credentials: "include",
    cache: "no-store"
  });
  if (check.ok) {
    const data = await check.json();
    if (data.authenticated) return data;
  }
  if (!user) return null;
  const idToken = await user.getIdToken(true);
  const response = await fetch(API + "/api/auth/session", {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Could not prepare your GoodBlox game session.");
  return data;
}
function gameUrl(roomId) {
  const url = new URL(CLIENT);
  url.searchParams.set("game", game.id);
  url.searchParams.set("place", game.title);
  if (roomId) url.searchParams.set("room", roomId);
  return url.href;
}
async function navigateToGame(roomId) {
  if (!game) return;
  $("PlayButton").disabled = true;
  $("PlayButton").textContent = "Opening game…";
  try {
    if (user) await establishSharedSession();
    location.href = gameUrl(roomId);
  } catch (error) {
    status(error.message);
    $("PlayButton").disabled = false;
    $("PlayButton").textContent = "▶ PLAY";
  }
}
function updateOwnerEditor() {
  const owns = !!(user && game && game.ownerUid && user.uid === game.ownerUid);
  $("OwnerEditor").classList.toggle("hidden", !owns);
  if (owns) {
    $("EditTitle").value = game.title || "";
    $("EditDescription").value = game.description || "";
    $("EditVisibility").value = game.visibility === "private" ? "private" : "public";
  }
}
async function loadServers() {
  if (!game) return;
  try {
    const response = await fetch(`${API}/api/games/${encodeURIComponent(game.id)}/servers`, {
      credentials: "include",
      cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not load servers.");
    servers = Array.isArray(data.servers) ? data.servers : [];
    status(`${servers.length} active server${servers.length === 1 ? "" : "s"}`);
    const list = $("ServerList");
    list.replaceChildren();
    if (!servers.length) {
      const empty = document.createElement("div");
      empty.className = "ServerRow";
      empty.textContent = "No active servers yet. Press PLAY to start one.";
      list.append(empty);
      return;
    }
    for (const server of servers) {
      const row = document.createElement("div");
      row.className = "ServerRow";
      const info = document.createElement("div");
      const heading = document.createElement("b");
      heading.textContent = `Server ${String(server.id).slice(0, 8)} · ${server.playerCount}/${server.maxPlayers} Players`;
      const roster = document.createElement("div");
      roster.className = "ServerPlayers";
      for (const player of (server.players || []).slice(0, 16)) {
        const chip = document.createElement("span");
        chip.className = "ServerPlayer";
        chip.append(makePlayerAvatar(player));
        const name = document.createElement("span");
        name.textContent = `${player.host ? "★ " : ""}${player.name}`;
        chip.append(name);
        roster.append(chip);
      }
      info.append(heading, roster);
      const join = document.createElement("button");
      join.type = "button";
      join.id = "JoinServer";
      join.textContent = "Join";
      join.disabled = Number(server.playerCount) >= Number(server.maxPlayers);
      join.addEventListener("click", () => navigateToGame(server.id));
      row.append(info, join);
      list.append(row);
    }
  } catch (error) {
    status(error.message);
  }
}
async function loadGame() {
  if (!gameId) {
    $("PlaceHeading").textContent = "Game not found";
    status("Missing game ID.");
    return;
  }
  try {
    const response = await fetch(`${API}/api/games/${encodeURIComponent(gameId)}`, {
      credentials: "include",
      cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(response.status === 404 ? "Game not found or private." : (data.error || "Could not load game."));
    game = data;
    document.title = `${game.title} - GoodBlox`;
    $("PlaceHeading").textContent = game.title;
    $("Metadata").textContent =
      `Creator: ${game.ownerName || "GoodBlox"}\n` +
      `Visits: ${Number(game.playedCount || 0).toLocaleString()}\n` +
      `Last updated: ${game.updatedAt ? new Date(game.updatedAt).toLocaleString() : "Not available"}\n\n` +
      `${game.description || "No description provided."}`;
    $("GameThumbnail").src = safeImage(game.thumbnailUrl);
    $("GameThumbnail").onerror = () => {
      $("GameThumbnail").onerror = null;
      $("GameThumbnail").src = DEFAULT_THUMBNAIL;
    };
    updateOwnerEditor();
    await loadServers();
    if (serverPoll) clearInterval(serverPoll);
    serverPoll = setInterval(() => {
      if (!document.hidden) loadServers();
    }, 5000);
  } catch (error) {
    $("PlaceHeading").textContent = "Game unavailable";
    status(error.message);
    $("GameThumbnail").src = DEFAULT_THUMBNAIL;
  }
}

$("PlayButton").addEventListener("click", async () => {
  if (!game) return;
  $("PlayButton").disabled = true;
  $("PlayButton").textContent = "Finding a server…";
  try {
    await loadServers();
    const available = servers.filter(server => Number(server.playerCount) < Number(server.maxPlayers));
    const selected = available.length ? available[Math.floor(Math.random() * available.length)] : null;
    await navigateToGame(selected ? selected.id : null);
  } finally {
    if (location.href.startsWith(location.origin) && $("PlayButton").disabled) {
      $("PlayButton").disabled = false;
      $("PlayButton").textContent = "▶ PLAY";
    }
  }
});

$("RefreshServers").addEventListener("click", loadServers);

$("SaveGame").addEventListener("click", async () => {
  if (!game || !user || user.uid !== game.ownerUid) return;
  $("SaveGame").disabled = true;
  ownerStatus("Saving changes…");
  try {
    await establishSharedSession();
    const response = await fetch(`${API}/api/games/${encodeURIComponent(game.id)}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: $("EditTitle").value.trim(),
        description: $("EditDescription").value,
        visibility: $("EditVisibility").value
      })
    });
    let data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not save game details.");

    const thumbnail = $("EditThumbnail").files[0];
    if (thumbnail) {
      const form = new FormData();
      form.append("thumbnail", thumbnail);
      const upload = await fetch(`${API}/api/games/${encodeURIComponent(game.id)}/thumbnail`, {
        method: "PUT", credentials: "include", body: form
      });
      data = await upload.json().catch(() => ({}));
      if (!upload.ok) throw new Error(data.error || "Could not update the thumbnail.");
    }

    const placeFile = $("EditGameFile").files[0];
    if (placeFile) {
      const form = new FormData();
      form.append("game", placeFile);
      const upload = await fetch(`${API}/api/games/${encodeURIComponent(game.id)}/file`, {
        method: "PUT", credentials: "include", body: form
      });
      data = await upload.json().catch(() => ({}));
      if (!upload.ok) throw new Error(data.error || "Could not replace the game file.");
    }

    $("EditThumbnail").value = "";
    $("EditGameFile").value = "";
    ownerStatus("Changes saved.");
    await loadGame();
  } catch (error) {
    ownerStatus(error.message);
  } finally {
    $("SaveGame").disabled = false;
  }
});

$("ShutdownServers").addEventListener("click", async () => {
  if (!game || !user || user.uid !== game.ownerUid) return;
  if (!confirm("Shut down every active server for this game?")) return;
  try {
    await establishSharedSession();
    const response = await fetch(`${API}/api/games/${encodeURIComponent(game.id)}/shutdown`, {
      method: "POST", credentials: "include"
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not shut down servers.");
    ownerStatus(`Closed ${Number(data.stopped) || 0} server(s).`);
    await loadServers();
  } catch (error) {
    ownerStatus(error.message);
  }
});

$("Report").addEventListener("click", async event => {
  event.preventDefault();
  if (!game) return;
  const reason = prompt("Briefly explain why you are reporting this game:");
  if (!reason || !reason.trim()) return;
  try {
    const session = await establishSharedSession();
    if (!session?.authenticated) throw new Error("Please sign in before reporting a game.");
    const response = await fetch(`${API}/api/games/${encodeURIComponent(game.id)}/report`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: reason.trim().slice(0, 500) })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not submit report.");
    status("Your report was sent to GoodBlox moderation.");
  } catch (error) {
    status(error.message);
  }
});

onAuthStateChanged(auth, async nextUser => {
  user = nextUser || null;
  if (user) {
    try { await establishSharedSession(); } catch (error) { console.warn("[GoodBlox] session sync failed:", error); }
    $("LoginLink").classList.add("hidden");
    $("SignupLink").classList.add("hidden");
    $("SignedInName").textContent = user.displayName || user.email?.split("@")[0] || "Player";
    $("SignedIn").classList.remove("hidden");
  } else {
    $("LoginLink").classList.remove("hidden");
    $("SignupLink").classList.remove("hidden");
    $("SignedIn").classList.add("hidden");
  }
  updateOwnerEditor();
  if (!game) await loadGame();
});
window.addEventListener("pagehide", () => {
  if (serverPoll) clearInterval(serverPoll);
});

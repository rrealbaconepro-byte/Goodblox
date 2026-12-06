(() => {
  'use strict';

  const API = 'https://play.goodblox.xyz.ci';
  const PAGE_SIZE = 9;
  const state = { sort: 'popular', page: 1, games: [], account: null };
  const $ = id => document.getElementById(id);

  function setStatus(message) { $('catalogueStatus').textContent = message || ''; }
  function dateLabel(value) {
    if (!value) return 'Built-in game';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Unknown';
    const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    if (seconds < 60) return 'just now';
    if (seconds < 3600) return Math.floor(seconds / 60) + ' minutes ago';
    if (seconds < 86400) return Math.floor(seconds / 3600) + ' hours ago';
    if (seconds < 604800) return Math.floor(seconds / 86400) + ' days ago';
    return date.toLocaleDateString();
  }
  function api(path, options = {}) {
    return fetch(API + path, { credentials: 'include', cache: 'no-store', ...options });
  }
  async function loadAccount() {
    try {
      const response = await api('/api/auth/me');
      const data = await response.json();
      if (!response.ok || !data.authenticated) return;
      state.account = data;
      document.querySelectorAll('.auth-state-guest').forEach(el => el.style.display = 'none');
      document.querySelectorAll('.auth-state-user').forEach(el => el.style.display = 'inline');
      $('usernameDisplay').textContent = data.username || 'Player';
      if (state.games.length) render();
    } catch (_) {}
  }
  async function logout(event) {
    event.preventDefault();
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
    state.account = null;
    document.querySelectorAll('.auth-state-guest').forEach(el => el.style.display = 'inline');
    document.querySelectorAll('.auth-state-user').forEach(el => el.style.display = 'none');
  }
  function createButton(label, action) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = label;
    button.addEventListener('click', action);
    return button;
  }
  async function ownerAction(game, endpoint, method, body, label) {
    if (!state.account) return alert('Sign in to manage your games.');
    const response = await api(endpoint, {
      method,
      headers: body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
      body: body instanceof FormData ? body : (body ? JSON.stringify(body) : undefined)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || (label + ' failed.'));
    await loadGames();
  }
  function makeCard(game) {
    const card = document.createElement('article');
    card.className = 'game-card';
    const launch = document.createElement('a');
    launch.href = game.type === 'builtin'
      ? 'https://play.goodblox.xyz.ci/web/?place=' + encodeURIComponent(game.title)
      : 'https://play.goodblox.xyz.ci/web/?game=' + encodeURIComponent(game.id);
    launch.setAttribute('aria-label', 'Play ' + game.title);
    const image = document.createElement('img');
    image.className = 'game-thumb' + (game.thumbnailUrl ? '' : ' placeholder');
    image.alt = game.title + ' game thumbnail';
    image.loading = 'lazy';
    if (game.thumbnailUrl && /^https:\/\//i.test(game.thumbnailUrl)) image.src = game.thumbnailUrl;
    else image.removeAttribute('src');
    launch.append(image);
    launch.addEventListener('click', () => {
      api('/api/games/' + encodeURIComponent(game.id) + '/play', { method: 'POST' }).catch(() => {});
    });
    const title = document.createElement('a');
    title.className = 'game-title'; title.href = launch.href; title.textContent = game.title || 'Untitled game';
    const meta = document.createElement('div'); meta.className = 'game-meta';
    const updated = document.createElement('div'); updated.innerHTML = '<b>Updated:</b> ';
    updated.append(document.createTextNode(dateLabel(game.updatedAt || game.createdAt)));
    const creator = document.createElement('div'); creator.innerHTML = '<b>Creator:</b> ';
    const creatorName = document.createElement('a'); creatorName.href = game.type === 'builtin' ? '#' : '/User.html'; creatorName.textContent = game.ownerName || 'Player';
    creator.append(creatorName);
    const played = document.createElement('div'); played.innerHTML = '<b>Played:</b> ';
    played.append(document.createTextNode((Number(game.playedCount) || 0).toLocaleString() + ' times'));
    meta.append(updated, creator, played);
    card.append(launch, title, meta);

    if (game.type === 'community' && state.account && game.ownerUid === state.account.uid) {
      const tools = document.createElement('div'); tools.className = 'game-owner-tools';
      tools.append(createButton(game.visibility === 'private' ? 'Make Public' : 'Make Private', async () => {
        try { await ownerAction(game, '/api/games/' + game.id, 'PATCH', { visibility: game.visibility === 'private' ? 'public' : 'private' }, 'Visibility update'); }
        catch (error) { alert(error.message); }
      }));
      const fileInput = document.createElement('input'); fileInput.type = 'file'; fileInput.accept = '.rbxlx,.xml'; fileInput.hidden = true;
      tools.append(createButton('Replace File', () => fileInput.click()));
      fileInput.addEventListener('change', async () => {
        if (!fileInput.files[0]) return;
        const form = new FormData(); form.append('game', fileInput.files[0]);
        try { await ownerAction(game, '/api/games/' + game.id + '/file', 'PUT', form, 'File replacement'); }
        catch (error) { alert(error.message); }
      });
      tools.append(fileInput);
      tools.append(createButton('Shut Down Servers', async () => {
        if (!confirm('Shut down every active server for this game? Other games will not be affected.')) return;
        try {
          const response = await api('/api/games/' + game.id + '/shutdown', { method: 'POST' });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Shutdown failed.');
          alert('Stopped ' + (result.stopped || 0) + ' server(s) for this game.');
        } catch (error) { alert(error.message); }
      }));
      card.append(tools);
    }
    return card;
  }
  function render() {
    const list = $('GamesList'); list.replaceChildren();
    const pages = Math.max(1, Math.ceil(state.games.length / PAGE_SIZE));
    state.page = Math.min(state.page, pages);
    const start = (state.page - 1) * PAGE_SIZE;
    const visible = state.games.slice(start, start + PAGE_SIZE);
    $('pageNumber').textContent = String(state.page);
    $('pageCount').textContent = String(pages);
    $('nextPage').disabled = state.page >= pages;
    if (!visible.length) {
      const empty = document.createElement('div'); empty.className = 'empty-state';
      empty.textContent = 'No games have been published yet. Community games and official GoodBlox games will appear here.';
      list.append(empty); return;
    }
    visible.forEach(game => list.append(makeCard(game)));
  }
  async function loadGames() {
    setStatus('Loading GoodBlox games…');
    try {
      const endpoint = state.sort === 'mine' ? '/api/my-games' : '/api/games?sort=' + encodeURIComponent(state.sort);
      const response = await api(endpoint);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load games.');
      state.games = Array.isArray(data.games) ? data.games : [];
      state.page = 1;
      $('catalogueHeading').textContent = state.sort === 'updated' ? 'Recently Updated' : (state.sort === 'mine' ? 'My Games' : 'Most Popular');
      setStatus(state.games.length + ' games');
      render();
    } catch (error) {
      setStatus(error.message);
      $('GamesList').replaceChildren();
    }
  }

  document.querySelectorAll('[data-sort]').forEach(link => link.addEventListener('click', event => {
    event.preventDefault(); state.sort = link.dataset.sort; state.page = 1;
    document.querySelectorAll('[data-sort]').forEach(item => item.classList.toggle('active', item === link));
    loadGames();
  }));
  $('nextPage').addEventListener('click', () => { state.page++; render(); });
  $('changeCharacter').addEventListener('click', () => {
    window.location.href = 'https://play.goodblox.xyz.ci/web/?avatar=1';
  });
  $('logoutBtn').addEventListener('click', logout);
  Promise.all([loadAccount(), loadGames()]);
})();

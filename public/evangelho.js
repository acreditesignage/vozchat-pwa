const entryPath = '/evangelho';
const endpoint = '/api/evangelho';
const filters = [['all', 'Tudo'], ['live', 'Ao vivo'], ['clip', 'Vídeos']];

export function evangelhoRoute(search, activeProfile) {
  const params = new URLSearchParams(search);
  if (params.get('live')) return { view: 'room', id: params.get('live') };
  if (params.has('profile')) return { view: 'profile', id: params.get('profile') || activeProfile };
  return { view: 'feed' };
}

export function feedItems(lives, clips, filter) {
  const items = [];
  if (filter !== 'clip') items.push(...lives.map(entry => ({ kind: 'live', entry })));
  if (filter !== 'live') items.push(...clips.map(entry => ({ kind: 'clip', entry })));
  return items.sort((a, b) => Date.parse(b.entry.createdAt) - Date.parse(a.entry.createdAt));
}

const icons = {
  logo: '<path d="M4 17 9 7l3 6 3-6 5 10M4 20h16M12 2v4m-2-2h4"/>',
  feed: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M9 8l7 4-7 4z"/>',
  person: '<circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
  chat: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l2.3-3.6A8.5 8.5 0 1 1 21 11.5ZM8 12h8"/>',
  live: '<circle cx="12" cy="12" r="1.4"/><path d="M8 8a5.7 5.7 0 0 0 0 8m8-8a5.7 5.7 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>',
  video: '<rect x="3" y="5" width="13" height="14" rx="3"/><path d="m16 9 5-3v12l-5-3"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  upRight: '<path d="M6 18 18 6M8 6h10v10"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  exit: '<path d="M10 3H5v18h5m5-4 5-5-5-5m5 5H9"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',
  refresh: '<path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
  play: '<path d="m8 5 12 7-12 7z"/>',
};

function icon(name, size = 20) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.55');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = icons[name];
  return svg;
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(text, className, action, symbol) {
  const element = node('button', className);
  element.type = 'button';
  if (symbol) element.append(icon(symbol));
  element.append(text);
  if (action) element.addEventListener('click', action);
  return element;
}

function link(text, href, className, symbol) {
  const element = node('a', className);
  element.href = href;
  if (symbol) element.append(icon(symbol));
  if (text) element.append(text);
  return element;
}

const profileHref = id => `${entryPath}?profile=${encodeURIComponent(id ?? '')}`;
const roomHref = id => `${entryPath}?live=${encodeURIComponent(id)}`;

function brand() {
  const element = link('', entryPath, 'ev-brand');
  element.append(node('span', 'ev-brand-mark'), node('span', 'ev-brand-name'));
  element.firstChild.append(icon('logo', 23));
  element.lastChild.append(node('strong', '', 'VozChat'), node('span', '', 'EVANGELHO'));
  element.setAttribute('aria-label', 'VozChat Evangelho');
  return element;
}

function avatar(profile, large = false) {
  const element = node('span', `ev-avatar${large ? ' ev-avatar-large' : ''}`);
  element.setAttribute('aria-hidden', 'true');
  const initials = (profile.name || 'Perfil').trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('');
  element.append(node('span', '', initials));
  if (profile.avatarUrl) {
    const image = node('img');
    image.alt = '';
    image.src = profile.avatarUrl;
    image.addEventListener('error', () => image.remove(), { once: true });
    element.append(image);
  }
  return element;
}

async function api(path, { method = 'GET', data, body, headers = {} } = {}) {
  if (data !== undefined) headers = { 'Content-Type': 'application/json', ...headers };
  const result = await fetch(path, {
    method, headers, body: data === undefined ? body : JSON.stringify(data), cache: 'no-store'
  }).catch(() => { throw new Error('Verifique sua conexão e tente novamente.'); });
  const payload = await result.json().catch(() => ({}));
  if (!result.ok) {
    const error = new Error(payload.error || 'Não foi possível concluir. Tente novamente.');
    error.status = result.status;
    throw error;
  }
  return payload;
}

function startApp(app) {
  let me;
  let identities = [];
  let filter = 'all';
  let cleanup = () => {};
  let authTimer;
  let routeVersion = 0;
  let currentDialog;
  let loadingCatalog = null;
  let catalog = { lives: [], clips: [], errors: [], loaded: false };
  let main;

  function clearView() {
    clearTimeout(authTimer);
    currentDialog?.close();
    cleanup();
    cleanup = () => {};
    app.replaceChildren();
    app.setAttribute('aria-busy', 'false');
  }

  function navigate(href) {
    if (location.pathname + location.search !== href) history.pushState(null, '', href);
    renderRoute(true);
  }

  async function loadSession() {
    try {
      const data = await api('/api/bootstrap');
      me = data.user;
      identities = data.identities || [];
      renderRoute();
    } catch (error) {
      if (error.status === 401) {
        renderAuth('welcome');
        return;
      }
      clearView();
      app.append(statePanel('Sem conexão com o VozChat', 'Verifique sua conexão e tente novamente.', 'refresh', button('Tentar novamente', 'ev-button ev-primary', loadSession)));
    }
  }

  function renderAuth(mode, focus = false) {
    clearView();
    const invited = evangelhoRoute(location.search).view === 'room';
    const screen = node('main', 'ev-auth');
    const art = node('section', 'ev-auth-art');
    art.append(brand());
    const frame = node('div', 'ev-auth-ornament');
    frame.setAttribute('aria-hidden', 'true');
    frame.append(icon('logo', 172));
    art.append(frame, node('p', 'ev-auth-script', 'Pregações ao vivo e vídeos da comunidade.'));
    const panel = node('section', 'ev-auth-panel');
    const content = node('div', 'ev-auth-content');
    panel.append(content);
    screen.append(art, panel);
    app.append(screen);
    if (invited) {
      const invite = node('p', 'ev-invite-note');
      invite.append(icon('live', 18), 'Você recebeu um convite para uma live.');
      content.append(invite);
    }
    if (mode === 'welcome') {
      const title = node('h1', '', 'Bem-vindo ao VozChat.');
      title.tabIndex = -1;
      content.append(title, node('p', 'ev-description', 'Crie sua conta ou entre para assistir e compartilhar pregações.'));
      const actions = node('div', 'ev-auth-actions');
      actions.append(
        button('Criar conta', 'ev-button ev-primary', () => renderAuth('register', true), 'arrow'),
        button('Entrar', 'ev-button ev-secondary', () => renderAuth('login', true))
      );
      content.append(actions);
      authTimer = setTimeout(() => renderAuth('register', true), 3000);
      return;
    }
    const registering = mode === 'register';
    const heading = node('h1', '', registering ? 'Crie sua conta.' : 'Entre na sua conta.');
    const form = node('form', 'ev-form');
    const identity = field(registering ? 'Seu nome' : 'ID ou nome de usuário', registering ? 'name' : 'username', {
      required: true, autocomplete: registering ? 'name' : 'username', minLength: registering ? 2 : 1,
      maxLength: registering ? 48 : 80, autocapitalize: registering ? 'words' : 'none', spellcheck: false
    });
    const password = field('Senha', 'password', {
      type: 'password', required: true, minLength: registering ? 8 : 1, maxLength: 128,
      autocomplete: registering ? 'new-password' : 'current-password'
    }, registering ? 'Use pelo menos 8 caracteres.' : undefined);
    const submit = button(registering ? 'Criar conta' : 'Entrar', 'ev-button ev-primary', null, 'arrow');
    submit.type = 'submit';
    const err = node('p', 'ev-error');
    err.setAttribute('role', 'alert');
    form.append(identity.wrap, password.wrap, err, submit);
    const switchAuth = node('div', 'ev-auth-switch');
    switchAuth.append(registering ? 'Já tem conta?' : 'Ainda não tem conta?', button(registering ? 'Entrar' : 'Criar conta', 'ev-text-button', () => renderAuth(registering ? 'login' : 'register', true)));
    content.append(heading, form, switchAuth);
    if (focus) identity.input.focus();
    form.addEventListener('submit', async event => {
      event.preventDefault();
      for (const control of form.elements) control.disabled = true;
      err.textContent = '';
      try {
        const credentials = { [identity.input.name]: identity.input.value.trim(), password: password.input.value };
        const data = await api(registering ? '/api/register' : '/api/login', { method: 'POST', data: credentials });
        me = data.user;
        identities = [];
        try {
          const account = await api('/api/bootstrap');
          me = account.user;
          identities = account.identities || [];
        } catch { /* Authentication already returned the active user. */ }
        renderRoute(true);
      } catch (error) {
        err.textContent = error.message;
        for (const control of form.elements) control.disabled = false;
      }
    });
  }

  function shell(route) {
    const frame = node('div', 'ev-shell');
    const sidebar = node('aside', 'ev-sidebar');
    sidebar.append(brand());
    const nav = node('nav', 'ev-nav');
    nav.setAttribute('aria-label', 'Navegação principal');
    const feed = link('Feed', entryPath, 'ev-nav-link', 'feed');
    const profile = link('Meu perfil', profileHref(me.publicId), 'ev-nav-link', 'person');
    if (route.view === 'feed') feed.setAttribute('aria-current', 'page');
    if (route.view === 'profile' && route.id === me.publicId) profile.setAttribute('aria-current', 'page');
    nav.append(feed, profile, link('Chat', '/chat', 'ev-nav-link', 'chat'));
    const account = link('', profileHref(me.publicId), 'ev-account');
    account.append(avatar(me), node('span', '', me.name), icon('upRight', 16));
    sidebar.append(nav, account);
    const top = node('header', 'ev-top');
    top.append(brand());
    const quick = link('', profileHref(me.publicId), 'ev-top-profile');
    quick.setAttribute('aria-label', 'Meu perfil');
    quick.append(avatar(me));
    top.append(quick);
    main = node('main', 'ev-main');
    main.id = 'ev-main';
    main.tabIndex = -1;
    if (route.view === 'room') main.classList.add('ev-main-room');
    frame.append(sidebar, top, main);
    const skip = link('Ir para o conteúdo', '#ev-main', 'ev-skip');
    app.append(skip, frame);
  }

  function renderRoute(focus = false) {
    if (!me) return;
    const route = evangelhoRoute(location.search, me.publicId);
    const version = ++routeVersion;
    clearView();
    shell(route);
    if (route.view === 'room') renderRoom(route.id, version);
    else if (route.view === 'profile') renderProfile(route.id, version);
    else renderFeed(version);
    if (focus) {
      window.scrollTo(0, 0);
      main.focus({ preventScroll: true });
    }
  }

  function expiredSession() {
    me = undefined;
    identities = [];
    catalog = { lives: [], clips: [], errors: [], loaded: false };
    loadingCatalog = null;
    ++routeVersion;
    renderAuth('login', true);
  }

  function refreshCatalog() {
    if (loadingCatalog) return loadingCatalog;
    const uid = me?.id;
    const request = Promise.allSettled([api(`${endpoint}/lives`), api(`${endpoint}/clips`)]).then(([lives, clips]) => {
      if (loadingCatalog !== request || uid !== me?.id) return;
      if ([lives, clips].some(result => result.status === 'rejected' && result.reason.status === 401)) {
        expiredSession();
        return;
      }
      catalog = {
        lives: lives.value?.lives || catalog.lives,
        clips: clips.value?.clips || catalog.clips,
        uploadEnabled: clips.value?.uploadEnabled ?? catalog.uploadEnabled,
        maxBytes: clips.value?.maxBytes ?? catalog.maxBytes,
        errors: [lives, clips].filter(result => result.status === 'rejected').map(result => result.reason.message),
        loaded: true
      };
    }).finally(() => { if (loadingCatalog === request) loadingCatalog = null; });
    loadingCatalog = request;
    return request;
  }

  function renderFeed(version) {
    const layout = node('div', 'ev-feed-layout');
    const column = node('div', 'ev-feed-column');
    const heading = node('header', 'ev-feed-heading');
    const title = node('h1', '', 'Pregações.');
    const accent = node('span', 'ev-heading-accent');
    accent.setAttribute('aria-hidden', 'true');
    heading.append(accent, title, node('p', '', 'Lives e vídeos da comunidade VozChat.'));
    const controls = node('div', 'ev-feed-controls');
    const group = node('div', 'ev-filters');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Filtrar publicações');
    const filtersByKey = new Map(filters.map(([key, label]) => [key, button(label, 'ev-filter', () => {
      filter = key;
      paint();
    }, key === 'live' ? 'live' : undefined)]));
    group.append(...filtersByKey.values());
    const refresh = button('', 'ev-refresh', () => sync(), 'refresh');
    refresh.setAttribute('aria-label', 'Atualizar feed');
    refresh.title = 'Atualizar feed';
    controls.append(group, refresh);
    const status = node('p', 'ev-feed-status');
    status.setAttribute('role', 'status');
    const list = node('div', 'ev-feed-list');
    const playback = watchVideos();
    const cards = new Map();
    let empty;
    column.append(heading, controls, status, list);
    layout.append(column, publishAside());
    main.append(layout);
    paint();
    sync();
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') sync(); }, 15000);
    document.addEventListener('visibilitychange', onVisibility);
    cleanup = () => {
      playback.destroy();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };

    function onVisibility() {
      if (document.visibilityState === 'visible') sync();
    }

    async function sync() {
      refresh.disabled = true;
      await refreshCatalog();
      if (version !== routeVersion) return;
      refresh.disabled = false;
      paint();
    }

    function paint() {
      for (const [key, toggle] of filtersByKey) toggle.setAttribute('aria-pressed', String(filter === key));
      status.textContent = catalog.errors.length ? 'Parte do feed está indisponível. Tente atualizar.' : '';
      const items = feedItems(catalog.lives, catalog.clips, filter);
      drawCards(items, { list, cards, playback });
      if (items.length) {
        empty?.remove();
        empty = undefined;
        return;
      }
      const [title, copy] = !catalog.loaded ? ['Carregando o feed…', ''] : catalog.errors.length ? ['Publicações indisponíveis', 'Tente atualizar o feed em instantes.'] : filter === 'live' ? ['Nenhuma live agora', 'Quando uma transmissão começar, ela aparecerá aqui.'] : filter === 'clip' ? ['Nenhum vídeo publicado', 'Os vídeos da comunidade aparecerão aqui.'] : ['Seu feed ainda está vazio', 'As próximas lives e os vídeos publicados aparecerão aqui.'];
      if (empty?.dataset.title === title) return;
      empty?.remove();
      empty = statePanel(title, copy, filter === 'live' ? 'live' : 'feed', catalog.loaded && !catalog.errors.length ? link('Meu perfil', profileHref(me.publicId), 'ev-button ev-secondary', 'arrow') : undefined);
      empty.dataset.title = title;
      list.append(empty);
    }
  }

  function publishAside() {
    const aside = node('aside', 'ev-publish-aside');
    const symbol = node('div', 'ev-publish-symbol');
    symbol.append(icon('live', 26));
    aside.append(symbol, node('h2', '', 'Compartilhe uma mensagem'), node('p', '', 'Inicie uma live ou publique um vídeo no seu perfil.'), link('Meu perfil', profileHref(me.publicId), 'ev-text-button', 'upRight'));
    return aside;
  }

  async function renderProfile(publicId, version) {
    const own = publicId === me.publicId;
    main.append(statePanel('Carregando perfil…', '', 'person'));
    let profile = own ? me : undefined;
    try {
      if (!own) {
        const { profile: result } = await api(`${endpoint}/profiles/${encodeURIComponent(publicId)}`);
        profile = result;
      }
    } catch (error) {
      if (version !== routeVersion) return;
      if (error.status === 401) return expiredSession();
      main.replaceChildren(statePanel('Perfil indisponível', error.message, 'person', link('Voltar ao feed', entryPath, 'ev-button ev-secondary')));
      return;
    }
    if (!profile || version !== routeVersion) return;
    const container = node('div', 'ev-profile');
    const head = node('header', 'ev-profile-header');
    const heading = node('div', 'ev-profile-identity');
    const names = node('div');
    names.append(node('h1', '', profile.name), node('p', '', `ID ${profile.publicId}`));
    heading.append(avatar(profile, true), names);
    head.append(heading);
    const actions = node('div', 'ev-profile-actions');
    const startButton = button('Iniciar live', 'ev-button ev-primary', () => {
      const active = catalog.lives.find(live => live.host?.id === me.id);
      if (active) navigate(roomHref(active.id));
      else startLive();
    }, 'live');
    const uploadButton = button('Publicar vídeo', 'ev-button ev-secondary', () => uploadClip(updateClips), 'upload');
    if (own) {
      actions.append(startButton, uploadButton);
      head.append(actions);
    }
    const title = node('h2', 'ev-section-title', 'Publicações');
    const status = node('p', 'ev-feed-status');
    status.setAttribute('role', 'status');
    const feedback = node('p', 'ev-feed-status');
    feedback.setAttribute('role', 'status');
    const list = node('div', 'ev-feed-list');
    const playback = watchVideos();
    const cards = new Map();
    container.append(head, title, status, feedback, list);
    if (own) container.append(accountControls());
    main.replaceChildren(container);
    cleanup = playback.destroy;
    if (catalog.loaded) paint();
    else status.textContent = 'Carregando publicações…';
    await refreshCatalog();
    if (version === routeVersion) paint();

    function paint() {
      const sameProfile = person => person?.publicId === publicId;
      const lives = catalog.lives.filter(entry => sameProfile(entry.host));
      const clips = catalog.clips.filter(entry => sameProfile(entry.owner));
      startButton.lastChild.textContent = lives.length ? 'Voltar à minha live' : 'Iniciar live';
      status.textContent = catalog.errors.length ? 'Parte das publicações está indisponível.' : '';
      const items = [...feedItems(lives, [], 'live'), ...feedItems([], clips, 'clip')];
      list.querySelector('.ev-empty')?.remove();
      drawCards(items, { list, cards, playback, deleteClip: own ? entry => confirmDelete(entry, updateClips) : null });
      if (!items.length) list.append(statePanel(catalog.errors.length ? 'Publicações indisponíveis' : 'Sem publicações', own ? 'Suas lives ativas e seus vídeos aparecerão aqui.' : 'As lives ativas e os vídeos deste perfil aparecerão aqui.', 'feed'));
    }

    function updateClips({ added, deleted }) {
      loadingCatalog = null;
      const clips = catalog.clips.filter(clip => clip.id !== (deleted || added?.id));
      catalog.clips = added ? [...clips, added] : clips;
      paint();
      feedback.textContent = added ? 'Vídeo publicado.' : 'Vídeo apagado.';
    }
  }

  function accountControls() {
    const controls = node('section', 'ev-account-controls');
    controls.append(node('h2', '', 'Conta'));
    const error = node('p', 'ev-error');
    error.setAttribute('role', 'alert');
    if (identities.length > 1) {
      const label = node('label', 'ev-field', 'Perfil ativo');
      const select = node('select');
      for (const identity of identities) {
        const option = node('option', '', identity.name);
        option.value = identity.id;
        option.selected = identity.id === me.id;
        select.append(option);
      }
      select.addEventListener('change', async () => {
        select.disabled = true;
        error.textContent = '';
        try {
          const result = await api(`/api/identities/${encodeURIComponent(select.value)}/activate`, { method: 'POST', data: {} });
          me = result.user;
          identities = result.identities;
          catalog = { lives: [], clips: [], errors: [], loaded: false };
          loadingCatalog = null;
          navigate(profileHref(me.publicId));
        } catch (failure) {
          error.textContent = failure.message;
          select.value = me.id;
          select.disabled = false;
        }
      });
      label.append(select);
      controls.append(label);
    }
    const signOut = button('Sair da conta', 'ev-button ev-secondary ev-sign-out', async () => {
      signOut.disabled = true;
      error.textContent = '';
      try {
        await api('/api/logout', { method: 'POST', data: {} });
        history.replaceState(null, '', entryPath);
        expiredSession();
      } catch (failure) {
        if (failure.status === 401) expiredSession();
        else error.textContent = failure.message;
      } finally { signOut.disabled = false; }
    }, 'exit');
    controls.append(signOut, error);
    return controls;
  }

  async function renderRoom(liveId, version) {
    const root = node('div', 'ev-room-root');
    root.id = 'ev-room-root';
    root.append(statePanel('Abrindo transmissão…', '', 'live'));
    main.append(root);
    const onExit = () => { if (version === routeVersion) navigate(entryPath); };
    try {
      const { mountEvangelhoRoom } = await import('/evangelho-room.bundle.js');
      if (version !== routeVersion) return;
      root.replaceChildren();
      const release = await mountEvangelhoRoom({ root, liveId, api, me, onExit });
      if (typeof release !== 'function') return;
      if (version === routeVersion) cleanup = release;
      else release();
    } catch (error) {
      if (version !== routeVersion) return;
      if (error.status === 401) return expiredSession();
      root.replaceChildren(statePanel('Não foi possível abrir a live', error.status ? error.message : 'Tente abrir a transmissão novamente.', 'live', link('Voltar ao feed', entryPath, 'ev-button ev-secondary')));
    }
  }

  function dialog(title, description, actionText, task) {
    const modal = node('dialog', 'ev-dialog');
    const form = node('form', 'ev-form');
    const heading = node('h2', '', title);
    const summary = node('p', 'ev-description', description);
    heading.id = 'ev-dialog-title';
    modal.setAttribute('aria-labelledby', heading.id);
    const close = button('', 'ev-dialog-close', () => modal.close(), 'close');
    close.setAttribute('aria-label', 'Fechar');
    const error = node('p', 'ev-error');
    error.setAttribute('role', 'alert');
    const progress = node('p', 'ev-progress');
    progress.setAttribute('role', 'status');
    const submit = button(actionText, 'ev-button ev-primary');
    submit.type = 'submit';
    const fields = node('div', 'ev-dialog-fields');
    form.append(fields, progress, error, submit);
    modal.append(close, heading, summary, form);
    app.append(modal);
    currentDialog = modal;
    modal.addEventListener('close', () => {
      modal.remove();
      if (currentDialog === modal) currentDialog = undefined;
    });
    let submitting = false;
    modal.addEventListener('cancel', event => { if (submitting) event.preventDefault(); });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submitting) return;
      const version = routeVersion;
      submitting = true;
      submit.disabled = true;
      close.disabled = true;
      error.textContent = '';
      try {
        await task(progress, modal, version);
      } catch (failure) {
        if (failure.status === 401 && version === routeVersion) expiredSession();
        else error.textContent = failure.message;
      } finally {
        submitting = false;
        submit.disabled = false;
        close.disabled = false;
        progress.textContent = '';
      }
    });
    return { modal, fields, submit };
  }

  function startLive() {
    const title = field('Título da live', 'title', { required: true, maxLength: 120 });
    let previewStream;
    let previewRequest = 0;
    const stopPreview = () => {
      ++previewRequest;
      for (const track of previewStream?.getTracks() || []) track.stop();
      previewStream = undefined;
      preview.srcObject = null;
    };
    const { modal, fields } = dialog('Iniciar live', 'Dê um título à transmissão. Você pode testar câmera e microfone antes de entrar.', 'Abrir sala ao vivo', async (progress, modal, version) => {
      stopPreview();
      preview.hidden = true;
      progress.textContent = 'Criando a sala…';
      try {
        const { live } = await api(`${endpoint}/lives`, { method: 'POST', data: { title: title.input.value.trim() } });
        if (version === routeVersion) {
          modal.close();
          navigate(roomHref(live.id));
        }
      } catch (error) {
        if (error.status === 409) {
          await refreshCatalog();
          const active = catalog.lives.find(live => live.host?.id === me?.id);
          if (active && version === routeVersion) {
            modal.close();
            navigate(roomHref(active.id));
            return;
          }
        }
        throw error;
      }
    });
    const preview = node('video', 'ev-camera-preview');
    preview.hidden = true;
    preview.muted = true;
    preview.playsInline = true;
    preview.autoplay = true;
    const feedback = node('p', 'ev-feed-status');
    feedback.setAttribute('role', 'status');
    const test = button('Testar câmera e microfone', 'ev-button ev-secondary', async () => {
      const requested = ++previewRequest;
      test.disabled = true;
      feedback.textContent = 'Aguardando permissões…';
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Media devices unavailable');
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (!modal.open || requested !== previewRequest) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        previewStream = stream;
        preview.srcObject = stream;
        preview.hidden = false;
        feedback.textContent = 'Câmera e microfone disponíveis. O teste fica neste dispositivo.';
      } catch {
        if (requested === previewRequest) feedback.textContent = 'Não foi possível acessar a câmera e o microfone. Verifique as permissões do navegador.';
      } finally { test.disabled = Boolean(previewStream); }
    }, 'video');
    fields.append(title.wrap, test, preview, feedback);
    modal.addEventListener('close', stopPreview, { once: true });
    modal.showModal();
  }

  function uploadClip(updateClips) {
    if (catalog.uploadEnabled === false) {
      const { modal, submit } = dialog('Publicação indisponível', 'O envio de vídeos está temporariamente indisponível.', 'Fechar', (_, modal) => modal.close());
      submit.classList.remove('ev-primary');
      submit.classList.add('ev-secondary');
      modal.showModal();
      return;
    }
    const video = field('Vídeo da galeria', 'video', { type: 'file', accept: 'video/*', required: true });
    const title = field('Título (opcional)', 'title', { maxLength: 120 });
    const caption = field('Legenda (opcional)', 'caption', { maxLength: 500 }, undefined, true);
    const limit = catalog.maxBytes ? ` • até ${Math.floor(catalog.maxBytes / 1024 / 1024)} MB` : '';
    const { modal, fields } = dialog('Publicar vídeo', `Escolha um vídeo de até 90 segundos${limit}.`, 'Publicar vídeo', async (progress, modal, version) => {
      const file = video.input.files[0];
      if (!file) return;
      if (catalog.maxBytes && file.size > catalog.maxBytes) throw new Error('O arquivo ultrapassa o tamanho máximo permitido.');
      const { clip } = await postClip(file, title.input.value.trim(), caption.input.value.trim(), progress);
      if (version !== routeVersion) return;
      modal.close();
      updateClips({ added: clip });
    });
    fields.append(video.wrap, title.wrap, caption.wrap);
    modal.showModal();
  }

  function confirmDelete(entry, updateClips) {
    const { modal, submit } = dialog('Apagar vídeo', `“${entry.title}” será removido do seu perfil e do feed.`, 'Apagar vídeo', async (progress, modal, version) => {
      progress.textContent = 'Apagando vídeo…';
      await api(`${endpoint}/clips/${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
      if (version !== routeVersion) return;
      modal.close();
      updateClips({ deleted: entry.id });
    });
    submit.classList.add('ev-danger');
    modal.showModal();
  }

  app.addEventListener('click', event => {
    const anchor = event.target.closest('a');
    if (!me || !anchor || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const href = new URL(anchor.href);
    if (href.origin !== location.origin || href.pathname !== entryPath || href.hash) return;
    event.preventDefault();
    navigate(href.pathname + href.search);
  });
  window.addEventListener('popstate', () => { if (me) renderRoute(true); });
  loadSession();
}

function field(text, name, properties, hint, multiline = false) {
  const wrap = node('label', 'ev-field');
  wrap.append(node('span', '', text));
  const input = node(multiline ? 'textarea' : 'input');
  Object.assign(input, { name, ...properties });
  if (hint) {
    const note = node('small', '', hint);
    note.id = `ev-${name}-hint`;
    input.setAttribute('aria-describedby', note.id);
    wrap.append(input, note);
  } else wrap.append(input);
  return { wrap, input };
}

function statePanel(title, text, symbol, action) {
  const section = node('section', 'ev-empty');
  const emblem = node('div', 'ev-empty-icon');
  emblem.append(icon(symbol, 26));
  section.append(emblem, node('h2', '', title));
  if (text) section.append(node('p', '', text));
  if (action) section.append(action);
  return section;
}

function drawCards(items, { list, cards, playback, deleteClip }) {
  const keys = new Set(items.map(({ kind, entry }) => `${kind}:${entry.id}`));
  for (const [key, record] of cards) {
    if (keys.has(key)) continue;
    if (record.video) playback.remove(record.video);
    record.card.remove();
    cards.delete(key);
  }
  let previous = null;
  for (const { kind, entry } of items) {
    const key = `${kind}:${entry.id}`;
    if (!cards.has(key)) {
      const record = feedCard(kind, entry, deleteClip);
      cards.set(key, record);
      if (record.video) playback.add(record.video);
    }
    const { card } = cards.get(key);
    const target = previous?.nextElementSibling || (!previous ? list.firstElementChild : null);
    if (target !== card) list.insertBefore(card, target);
    previous = card;
  }
}

function feedCard(kind, entry, deleteClip) {
  const live = kind === 'live';
  const owner = live ? entry.host : entry.owner;
  const card = node('article', `ev-card ev-card-${kind}`);
  let video;
  const media = node('div', 'ev-card-media');
  if (live) {
    const label = node('span', 'ev-live-label', 'Ao vivo');
    const poster = link('', roomHref(entry.id), 'ev-live-poster');
    poster.setAttribute('aria-label', `Assistir ao vivo: ${entry.title}`);
    const wave = node('span', 'ev-live-wave');
    wave.append(icon('live', 60));
    const action = node('span', 'ev-button ev-primary');
    action.append(icon('play', 17), 'Assistir agora');
    poster.append(label, wave, action);
    media.append(poster);
  } else {
    video = node('video');
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.dataset.src = entry.mediaUrl;
    video.setAttribute('aria-label', entry.title);
    media.append(video);
  }
  const details = node('div', 'ev-card-details');
  details.append(node('h2', '', entry.title));
  if (entry.caption) details.append(node('p', 'ev-caption', entry.caption));
  const footer = node('div', 'ev-card-footer');
  const author = link('', profileHref(owner.publicId), 'ev-card-author');
  author.append(avatar(owner), node('span', '', owner.name));
  const date = node('time');
  date.dateTime = entry.createdAt;
  const parsed = new Date(entry.createdAt);
  date.textContent = Number.isNaN(parsed.valueOf()) ? '' : new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' }).format(parsed);
  footer.append(author, date);
  if (!live && deleteClip) {
    const remove = button('', 'ev-icon-button', () => deleteClip(entry), 'trash');
    remove.title = 'Apagar vídeo';
    remove.setAttribute('aria-label', `Apagar vídeo: ${entry.title}`);
    footer.append(remove);
  }
  details.append(footer);
  card.append(media, details);
  return { card, video };
}

function watchVideos() {
  const visibleShare = 0.35;
  const videos = new Set();
  const positions = new WeakMap();
  const load = video => {
    if (!video.getAttribute('src')) video.src = video.dataset.src;
  };
  const release = video => {
    video.pause();
    if (!video.getAttribute('src')) return;
    if (Number.isFinite(video.currentTime)) positions.set(video, video.currentTime);
    video.removeAttribute('src');
    video.load();
  };
  function onPlay(event) {
    for (const video of videos) if (video !== event.target) video.pause();
  }
  function restorePosition(event) {
    const video = event.target;
    const previous = positions.get(video);
    if (previous && previous < video.duration) video.currentTime = previous;
  }
  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const { target, intersectionRatio } of entries) {
      if (!videos.has(target)) continue;
      if (intersectionRatio >= visibleShare) load(target);
      else release(target);
    }
  }, { threshold: visibleShare }) : null;
  function pauseWhenHidden() {
    if (document.visibilityState === 'hidden') for (const video of videos) video.pause();
  }
  document.addEventListener('visibilitychange', pauseWhenHidden);
  window.addEventListener('pagehide', pauseWhenHidden);
  const remove = video => {
    observer?.unobserve(video);
    videos.delete(video);
    video.removeEventListener('play', onPlay);
    video.removeEventListener('loadedmetadata', restorePosition);
    release(video);
  };
  return {
    add(video) {
      videos.add(video);
      video.addEventListener('play', onPlay);
      video.addEventListener('loadedmetadata', restorePosition);
      if (observer) observer.observe(video);
      else load(video);
    },
    remove,
    destroy() {
      for (const video of videos) remove(video);
      observer?.disconnect();
      document.removeEventListener('visibilitychange', pauseWhenHidden);
      window.removeEventListener('pagehide', pauseWhenHidden);
    }
  };
}

function postClip(file, title, caption, progress) {
  return new Promise((resolve, reject) => {
    const upload = new XMLHttpRequest();
    upload.upload.addEventListener('progress', event => {
      progress.textContent = event.lengthComputable ? `Enviando… ${Math.round(event.loaded / event.total * 100)}%` : 'Enviando vídeo…';
    });
    upload.upload.addEventListener('load', () => { progress.textContent = 'Processando vídeo…'; });
    upload.addEventListener('load', () => {
      if (upload.status >= 200 && upload.status < 300) {
        resolve(upload.response);
        return;
      }
      const error = new Error(upload.response?.error || 'Falha ao publicar. Tente novamente.');
      error.status = upload.status;
      reject(error);
    });
    upload.addEventListener('error', () => reject(new Error('O envio foi interrompido. Verifique sua conexão.')));
    upload.open('POST', `${endpoint}/clips`);
    upload.responseType = 'json';
    upload.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    upload.setRequestHeader('X-Clip-Title', encodeURIComponent(title));
    upload.setRequestHeader('X-Clip-Caption', encodeURIComponent(caption));
    progress.textContent = 'Enviando vídeo…';
    upload.send(file);
  });
}

if (typeof document !== 'undefined') {
  startApp(document.getElementById('ev-app'));
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

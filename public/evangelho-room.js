import { Room, RoomEvent, Track, createLocalAudioTrack, createLocalVideoTrack, createLocalScreenTracks } from 'livekit-client';
import { DisconnectReason } from '@livekit/protocol';

export function createBroadcastMixer(context, music) {
  const output = context.createMediaStreamDestination();
  const voiceGain = context.createGain();
  const musicGain = context.createGain();
  const musicSource = context.createMediaElementSource(music);
  let microphone = null;
  let voiceSource = null;
  let closed = false;

  voiceGain.connect(output);
  musicSource.connect(musicGain);
  musicGain.connect(output);
  // The host hears the music but never the microphone loopback.
  musicGain.connect(context.destination);
  music.loop = true;

  function setMicrophone(stream) {
    voiceSource?.disconnect();
    microphone?.getTracks().forEach(track => track.stop());
    microphone = stream;
    voiceSource = stream ? context.createMediaStreamSource(stream) : null;
    voiceSource?.connect(voiceGain);
  }

  return {
    track: output.stream.getAudioTracks()[0],
    resume: () => context.resume(),
    setMicrophone,
    setVoiceLevel(value) { voiceGain.gain.value = value; },
    setMusicLevel(value) { musicGain.gain.value = value; },
    async play(url) {
      if (music.src !== url) music.src = url;
      await Promise.all([context.resume(), music.play()]);
    },
    pause() { music.pause(); },
    close() {
      if (closed) return;
      closed = true;
      music.pause();
      music.removeAttribute('src');
      music.load();
      setMicrophone(null);
      musicSource.disconnect();
      musicGain.disconnect();
      voiceGain.disconnect();
      output.stream.getAudioTracks().forEach(track => track.stop());
      void context.close().catch(() => {});
    },
  };
}

const pollInterval = 5000;
const heartbeatInterval = 10000;

export function mountEvangelhoRoom({ root, liveId, api, me, onExit }) {
  const doc = root.ownerDocument;
  const view = doc.defaultView;
  const path = '/api/evangelho/lives/' + encodeURIComponent(liveId);
  const section = doc.createElement('section');
  section.className = 'ev-room';
  section.setAttribute('aria-label', 'Transmissão ao vivo');
  section.innerHTML = `
    <header class="evr-header">
      <button type="button" data-action="exit" aria-label="Voltar ao feed" title="Voltar ao feed">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6M8 12h12"/></svg>
      </button>
      <div><span data-live-badge class="evr-live-badge">Ao vivo</span><h1 data-title>Transmissão</h1><p data-host></p></div>
      <button type="button" data-action="share" aria-label="Compartilhar live" title="Compartilhar live">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3m-4 4 4-4 4 4M7 11H5v9h14v-9h-2"/></svg>
      </button>
    </header>
    <input data-share-link class="evr-share-input" aria-label="Link da live" readonly hidden>
    <div class="evr-layout">
      <div class="evr-main">
        <section data-screens class="evr-screens" aria-label="Telas compartilhadas" hidden></section>
        <div class="evr-stage" aria-label="Palco">
          <div data-tiles class="evr-tiles"></div>
          <div data-stage-empty class="evr-stage-empty">Aguardando o vídeo do palco</div>
        </div>
        <figure data-verse class="evr-verse" hidden>
          <blockquote data-verse-text tabindex="0" aria-label="Passagem bíblica compartilhada"></blockquote>
          <figcaption>
            <span data-verse-credit></span>
            <button type="button" data-action="clear-verse" hidden>Retirar da tela</button>
          </figcaption>
        </figure>
        <div data-audio-outputs hidden></div>
        <div class="evr-transport">
          <p data-status role="status">Carregando transmissão…</p>
          <button type="button" data-action="sound" hidden>Ativar som</button>
          <button type="button" data-action="connect" hidden>Tentar reconectar</button>
        </div>
        <p data-feedback class="evr-feedback" role="status"></p>
        <section data-viewer class="evr-card evr-actions" aria-label="Participar da live" hidden>
          <button type="button" data-action="request">Pedir para participar</button>
          <button type="button" data-action="accept" hidden>Aceitar convite para o palco</button>
          <p data-requested hidden>Pedido enviado. Aguarde a resposta do anfitrião.</p>
        </section>
        <section data-devices class="evr-devices" aria-label="Câmera e microfone" hidden>
          <button type="button" data-action="microphone" aria-pressed="false" aria-label="Ligar microfone">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0Zm-3 5a6 6 0 0 0 12 0m-6 6v4m-3 0h6"/><path class="evr-device-off" d="M3 3l18 18"/></svg>
            <span>Microfone</span>
          </button>
          <button type="button" data-action="camera" aria-pressed="false" aria-label="Ligar câmera">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h11v12H4zm11 4 5-3v10l-5-3"/><path class="evr-device-off" d="M3 3l18 18"/></svg>
            <span>Câmera</span>
          </button>
          <button type="button" data-action="screen" aria-pressed="false" aria-label="Compartilhar tela">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18v13H3zm9 13v4m-4 0h8m-2-10-2-2-2 2m2-2v5"/></svg>
            <span>Tela</span>
          </button>
          <p data-device-description hidden></p>
        </section>
        <section data-studio class="evr-tools" aria-label="Ferramentas da live" hidden>
          <details class="evr-card" name="evr-tools" data-bible-tool>
            <summary>Bíblia</summary>
            <form data-search="bible" class="evr-search">
              <label>Referência bíblica<input name="q" type="search" placeholder="João 3:16" required></label>
              <button type="submit">Buscar</button>
            </form>
            <p data-bible-attribution class="evr-attribution" hidden></p>
            <div data-bible-results class="evr-results"></div>
            <figure data-bible-preview class="evr-preview" hidden>
              <blockquote data-preview-text></blockquote><figcaption data-preview-credit></figcaption>
              <button type="button" data-action="verse">Mostrar na live</button>
            </figure>
          </details>
          <details class="evr-card" name="evr-tools">
            <summary>Música</summary>
            <form data-search="music" class="evr-search">
              <label>Buscar no catálogo<input name="q" type="search" placeholder="Título ou artista"></label>
              <label>Categoria<select name="kind"><option value="">Todas</option><option value="music">Músicas</option><option value="instrumental">Instrumentais</option></select></label>
              <button type="submit">Buscar</button>
            </form>
            <div data-music-results class="evr-results"></div>
            <div data-music-transport class="evr-actions" hidden>
              <span data-current-music></span>
              <button type="button" data-action="music-toggle" aria-pressed="false">Tocar música</button>
            </div>
            <div class="evr-levels">
              <label>Volume da música<input data-level="music" type="range" min="0" max="100" value="25"></label>
              <label>Volume da voz<input data-level="voice" type="range" min="0" max="100" value="100"></label>
            </div>
          </details>
        </section>
      </div>
      <aside data-people class="evr-people" aria-label="Participantes" hidden>
        <details class="evr-card">
          <summary>Participantes <span data-requests-count class="evr-requests-count" hidden></span></summary>
          <div data-roster></div>
        </details>
        <div data-end class="evr-end" hidden>
          <button type="button" class="evr-danger" data-action="end">Encerrar live</button>
          <div data-end-confirm hidden>
            <p>Encerrar a transmissão para todas as pessoas?</p>
            <div class="evr-actions">
              <button type="button" class="evr-danger" data-action="confirm-end">Sim, encerrar</button>
              <button type="button" data-action="cancel-end">Cancelar</button>
            </div>
          </div>
        </div>
      </aside>
    </div>`;
  root.replaceChildren(section);

  const find = selector => section.querySelector(selector);
  const action = name => find(`[data-action="${name}"]`);
  const data = name => find(`[data-${name}]`);
  const post = (name, body) => api(path + '/' + name, { method: 'POST', data: body });
  const badge = data('live-badge');
  let alive = true;
  let ended = false;
  let live = null;
  let room = null;
  let connected = false;
  let connecting = false;
  let refreshing = false;
  let beating = false;
  let publishReady = false;
  let returnToAudienceTimer;
  let mediaEpoch = 0;
  let mutationRevision = 0;
  let snapshotRevision = 0;
  let appliedSnapshot = 0;
  let changing = false;
  let microphone = null;
  let voice = null;
  let camera = null;
  let screen = null;
  let mixer = null;
  let mixedTrack = null;
  let mixerPublication = null;
  let selectedMusic = null;
  let selectedPassage = null;
  let rosterSignature = '';
  const busyDevices = new Set();
  const attached = new Map();
  const tiles = new Map();
  const searches = new Map();

  function feedback(message = '') {
    if (alive) data('feedback').textContent = message;
  }

  function status(message, retry = false) {
    if (!alive) return;
    const output = data('status');
    output.textContent = message;
    output.hidden = message === 'Ao vivo';
    action('connect').hidden = !retry;
  }

  function messageFor(error, fallback) {
    if (error?.name === 'NotAllowedError') return 'Autorize o acesso no navegador e tente novamente.';
    if (error?.name === 'NotFoundError') return 'O navegador não encontrou esse dispositivo.';
    if (error?.name === 'NotReadableError') return 'O dispositivo já pode estar em uso. Tente novamente.';
    return Number(error?.status) ? error.message || fallback : fallback;
  }

  function stopTrack(track) {
    if (!track) return;
    const raw = track.mediaStreamTrack || track;
    raw.enabled = false;
    track.stop();
  }

  function unpublish(track) {
    if (!track) return;
    stopTrack(track);
    void room?.localParticipant.unpublishTrack(track).catch(() => {});
  }

  function detach(track) {
    const binding = attached.get(track);
    if (!binding) return;
    attached.delete(track);
    track.detach(binding.media);
    binding.media.pause();
    binding.media.remove();
    if (binding.screenPanel) {
      binding.screenPanel.remove();
      data('screens').hidden = !data('screens').childElementCount;
    }
  }

  function releaseDevices() {
    mediaEpoch++;
    detach(camera);
    detach(screen);
    unpublish(camera);
    unpublish(screen);
    unpublish(voice);
    unpublish(mixedTrack);
    mixer?.close();
    screen = camera = microphone = voice = mixer = mixedTrack = mixerPublication = null;
    if (alive) {
      action('music-toggle').textContent = 'Tocar música';
      action('music-toggle').setAttribute('aria-pressed', 'false');
      renderControls();
    }
  }

  function disconnect() {
    releaseDevices();
    const current = room;
    room = null;
    connected = false;
    publishReady = false;
    for (const track of attached.keys()) detach(track);
    if (current) {
      current.removeAllListeners();
      void current.disconnect().catch(() => {});
    }
    if (alive) {
      action('sound').hidden = true;
      renderControls();
    }
  }

  function profileIdFor(participant) {
    const identity = String(participant.identity);
    const prefix = liveId + ':';
    return identity.startsWith(prefix) ? identity.slice(prefix.length) : identity;
  }

  function close() {
    if (!alive) return;
    alive = false;
    view.clearInterval(pollTimer);
    view.clearInterval(heartbeatTimer);
    view.clearTimeout(returnToAudienceTimer);
    disconnect();
    section.remove();
  }

  function exit() {
    close();
    onExit?.();
  }

  function endLocally() {
    ended = true;
    disconnect();
    view.clearInterval(pollTimer);
    view.clearInterval(heartbeatTimer);
    view.clearTimeout(returnToAudienceTimer);
    badge.textContent = 'Encerrada';
    badge.classList.remove('evr-live-badge');
    data('verse').hidden = true;
    data('stage-empty').textContent = 'A transmissão terminou';
    data('stage-empty').hidden = false;
    data('tiles').replaceChildren();
    tiles.clear();
    renderControls();
    renderRoster();
    status('A transmissão foi encerrada.');
  }

  function handleRoomError(error, fallback) {
    if (!alive) return;
    if (Number(error?.status) === 410) endLocally();
    else feedback(messageFor(error, fallback));
  }

  function renderTiles() {
    const present = new Set();
    for (const person of live?.stage || []) {
      const id = String(person.id);
      present.add(id);
      let entry = tiles.get(id);
      if (!entry) {
        const figure = doc.createElement('figure');
        figure.className = 'evr-tile';
        const video = doc.createElement('div');
        video.className = 'evr-video';
        const initials = doc.createElement('span');
        initials.className = 'evr-initials';
        initials.setAttribute('aria-hidden', 'true');
        const caption = doc.createElement('figcaption');
        video.append(initials);
        figure.append(video, caption);
        entry = { figure, video, initials, caption };
        tiles.set(id, entry);
        data('tiles').append(figure);
      }
      entry.initials.textContent = (person.name || 'V').trim().charAt(0).toUpperCase();
      entry.caption.textContent = person.name || 'Participante';
    }
    for (const [id, entry] of tiles) {
      if (present.has(id)) continue;
      entry.figure.remove();
      tiles.delete(id);
    }
    for (const { media, participantId, video, screenPanel } of attached.values()) {
      if (screenPanel) continue;
      const target = tiles.get(participantId)?.video;
      if (video && target && media.parentNode !== target) target.append(media);
      if (video && !target && media.parentNode) media.remove();
    }
    data('tiles').classList.toggle('evr-tiles-many', present.size > 2);
    data('stage-empty').hidden = present.size > 0;
  }

  function rosterGroup(label, people, entries) {
    const heading = doc.createElement('h3');
    heading.textContent = `${label} · ${people.length}`;
    const list = doc.createElement('ul');
    for (const person of people) {
      const item = doc.createElement('li');
      const name = doc.createElement('span');
      name.textContent = person.name || 'Participante';
      item.append(name);
      if (String(person.id) !== String(me?.id)) {
        for (const [initialCommand, initialLabel] of entries) {
          const release = initialCommand === 'mute' && person.micLocked;
          const command = release ? 'unmute' : initialCommand;
          const label = release ? 'Liberar microfone' : initialLabel;
          if (command === 'invite' && person.invited) continue;
          const button = doc.createElement('button');
          button.type = 'button';
          button.dataset.action = command;
          button.dataset.profileId = person.id;
          button.textContent = label;
          button.setAttribute('aria-label', label + ' · ' + name.textContent);
          item.append(button);
        }
      }
      list.append(item);
    }
    data('roster').append(heading, list);
  }

  function renderRoster() {
    data('people').hidden = !live || ended;
    if (!live || ended) return;
    const isHost = live.role === 'host';
    data('end').hidden = !isHost;
    const count = isHost ? live.requests?.length || 0 : 0;
    const requestsCount = data('requests-count');
    requestsCount.textContent = count === 1 ? '1 pedido' : `${count} pedidos`;
    requestsCount.hidden = count === 0;
    const signature = JSON.stringify([live.role, live.stage, live.audience, live.requests]);
    if (signature === rosterSignature) return;
    rosterSignature = signature;
    data('roster').replaceChildren();
    rosterGroup('Palco', live.stage || [], isHost ? [['mute', 'Silenciar'], ['remove', 'Retirar']] : []);
    rosterGroup('Plateia', live.audience || [], isHost ? [['invite', 'Convidar']] : []);
    if (isHost) rosterGroup('Pedidos para participar', live.requests || [], [['approve', 'Aprovar']]);
  }

  function renderControls() {
    const role = ended ? null : live?.role;
    const publishing = role === 'host' || role === 'guest';
    const devicesReady = connected && publishReady && room?.localParticipant.permissions?.canPublish !== false;
    const micLocked = role === 'guest' && live.micLocked;
    data('devices').hidden = !publishing;
    data('studio').hidden = role !== 'host';
    data('viewer').hidden = role !== 'viewer';
    const micOn = role === 'host' ? !!microphone?.active : !!voice && !voice.isMuted;
    action('microphone').setAttribute('aria-label', micLocked ? 'Microfone silenciado pelo anfitrião' : micOn ? 'Desligar microfone' : 'Ligar microfone');
    action('microphone').setAttribute('aria-pressed', String(micOn));
    action('microphone').disabled = !devicesReady || micLocked || busyDevices.has('microphone');
    action('camera').setAttribute('aria-label', camera ? 'Desligar câmera' : 'Ligar câmera');
    action('camera').setAttribute('aria-pressed', String(!!camera));
    action('camera').disabled = !devicesReady || busyDevices.has('camera');
    const screenSupported = typeof view.navigator.mediaDevices?.getDisplayMedia === 'function';
    action('screen').disabled = !devicesReady || !screenSupported || busyDevices.has('screen');
    action('screen').setAttribute('aria-label', screen ? 'Parar de compartilhar tela' : 'Compartilhar tela');
    action('screen').setAttribute('aria-pressed', String(!!screen));
    action('screen').title = screenSupported ? action('screen').getAttribute('aria-label') : 'Este navegador não permite compartilhar a tela.';
    data('device-description').hidden = devicesReady && !micLocked && screenSupported;
    data('device-description').textContent = micLocked ? 'Microfone silenciado pelo anfitrião.' : !devicesReady
      ? 'Aguardando conexão com o palco…' : 'Este navegador não permite compartilhar a tela.';
    action('request').hidden = !!live?.invited || !!live?.requested;
    action('accept').hidden = !live?.invited;
    data('requested').hidden = !live?.requested || !!live?.invited;
    action('clear-verse').hidden = role !== 'host' || !live?.verse;
    action('music-toggle').disabled = !devicesReady || busyDevices.has('music');
    for (const button of data('music-results').querySelectorAll('button')) {
      button.disabled = !devicesReady || busyDevices.has('music');
    }
  }

  function applyLive(next, revision = ++snapshotRevision) {
    if (!next || !alive || ended || revision < appliedSnapshot) return;
    appliedSnapshot = revision;
    const previousRole = live?.role;
    live = next;
    if (previousRole && previousRole !== live.role) {
      publishReady = false;
      if (live.role === 'viewer') releaseDevices();
    }
    if (live.role === 'guest' && live.micLocked && voice) {
      const previousVoice = voice;
      voice = null;
      unpublish(previousVoice);
    }
    data('title').textContent = live.title || 'Transmissão';
    data('host').textContent = live.host?.name || '';
    data('verse').hidden = !live.verse;
    data('verse-text').textContent = live.verse?.text || '';
    data('verse-credit').textContent = live.verse ? passageCredit(live.verse) : '';
    renderTiles();
    renderControls();
    renderRoster();
    if (previousRole && previousRole !== live.role && live.role !== 'viewer' && !changing) void heartbeat();
  }

  function attach(track, participant, local = false, source = track.source) {
    if (!alive || ended || attached.has(track)) return;
    const video = track.kind === Track.Kind.Video;
    const media = track.attach();
    media.autoplay = true;
    media.playsInline = true;
    if (video || local) media.muted = true;
    const participantId = profileIdFor(participant);
    attached.set(track, { media, participantId, video });
    if (video && source && source === Track.Source.ScreenShare) {
      const panel = doc.createElement('figure');
      const caption = doc.createElement('figcaption');
      caption.textContent = 'Tela de ' + (participant.name || live.stage.find(person => String(person.id) === participantId)?.name || 'participante');
      panel.append(media, caption);
      attached.get(track).screenPanel = panel;
      data('screens').append(panel);
      data('screens').hidden = false;
    } else if (video) {
      const target = tiles.get(participantId)?.video;
      if (target) target.append(media);
    } else {
      data('audio-outputs').append(media);
      void media.play().catch(() => {
        if (alive && attached.has(track)) action('sound').hidden = false;
      });
    }
  }

  async function refresh(retryConnection = false) {
    if (!alive || ended || refreshing || changing) return;
    refreshing = true;
    const revision = mutationRevision;
    const snapshot = ++snapshotRevision;
    try {
      const result = await api(path, { method: 'GET' });
      if (mutationRevision === revision) applyLive(result.live, snapshot);
      if (alive && live && !room && !connecting && (retryConnection || action('connect').hidden)) void connect();
    } catch (error) {
      if (!live && Number(error?.status) !== 410) status(messageFor(error, 'Não foi possível abrir esta live.'), true);
      else handleRoomError(error, 'Não foi possível atualizar a transmissão.');
    } finally {
      refreshing = false;
    }
  }

  async function heartbeat() {
    if (!alive || ended || !connected || beating) return;
    const current = room;
    const revision = mutationRevision;
    const snapshot = ++snapshotRevision;
    beating = true;
    try {
      const result = await post('heartbeat');
      if (!alive || ended || current !== room || !connected) return;
      if (mutationRevision === revision && !changing) {
        applyLive(result.live, snapshot);
        publishReady = !!result.publishReady && result.live?.role === live?.role && live?.role !== 'viewer';
        renderControls();
      }
    } catch (error) {
      if (current === room) handleRoomError(error, 'A conexão com a live falhou. Tentando novamente…');
    } finally {
      beating = false;
    }
  }

  async function connect() {
    if (!alive || ended || connecting || room) return;
    if (!live) {
      await refresh(true);
      return;
    }
    connecting = true;
    status('Conectando à transmissão…');
    feedback();
    let current;
    try {
      const credentials = await post('token');
      if (!alive || ended) return;
      current = new Room({ adaptiveStream: true, dynacast: true });
      room = current;
      current.on(RoomEvent.TrackSubscribed, (track, publication, participant) => attach(track, participant, false, publication?.source));
      current.on(RoomEvent.TrackUnsubscribed, detach);
      current.on(RoomEvent.TrackMuted, (publication, participant) => {
        const binding = attached.get(publication.track);
        if (binding?.video) binding.media.hidden = true;
        if (participant === current.localParticipant) renderControls();
      });
      current.on(RoomEvent.TrackUnmuted, (publication, participant) => {
        const binding = attached.get(publication.track);
        if (binding?.video) binding.media.hidden = false;
        if (participant === current.localParticipant) renderControls();
      });
      current.on(RoomEvent.LocalTrackUnpublished, publication => {
        const track = publication.track;
        if (track === camera) {
          detach(camera);
          stopTrack(camera);
          camera = null;
        }
        if (track === voice) {
          stopTrack(voice);
          voice = null;
        }
        if (track === screen) {
          detach(screen);
          stopTrack(screen);
          screen = null;
        }
        renderControls();
      });
      current.on(RoomEvent.ActiveSpeakersChanged, speakers => {
        for (const [id, entry] of tiles) {
          entry.figure.classList.toggle('evr-speaking', speakers.some(speaker => profileIdFor(speaker) === id));
        }
      });
      current.on(RoomEvent.AudioPlaybackStatusChanged, () => {
        if (room === current) action('sound').hidden = current.canPlaybackAudio;
      });
      current.on(RoomEvent.Reconnecting, () => {
        if (room !== current) return;
        connected = publishReady = false;
        renderControls();
        status('Reconectando à transmissão…');
      });
      current.on(RoomEvent.Reconnected, () => {
        if (room !== current) return;
        connected = true;
        status('Ao vivo');
        void heartbeat();
      });
      current.on(RoomEvent.ParticipantPermissionsChanged, (_permissions, participant) => {
        if (current === room && participant === current.localParticipant) renderControls();
      });
      current.on(RoomEvent.Disconnected, reason => {
        if (room !== current) return;
        const removedFromStage = reason === DisconnectReason.PARTICIPANT_REMOVED && live?.role !== 'host';
        disconnect();
        if (removedFromStage) {
          status('Voltando à plateia…');
          returnToAudienceTimer = view.setTimeout(() => void refresh(true), 1500);
          return;
        }
        status('Conexão interrompida.', true);
        void refresh();
      });
      await current.connect(credentials.url, credentials.token, { autoSubscribe: true });
      if (!alive || ended || current !== room) {
        await current.disconnect();
        return;
      }
      connected = true;
      status('Ao vivo');
      action('sound').hidden = current.canPlaybackAudio;
      await heartbeat();
    } catch (error) {
      if (current && current === room) disconnect();
      if (!alive || ended) return;
      if (Number(error?.status) === 410) endLocally();
      else status(messageFor(error, 'Não foi possível conectar ao vídeo ao vivo.'), true);
    } finally {
      connecting = false;
    }
  }

  async function change(name, body) {
    if (changing || ended) return;
    changing = true;
    mutationRevision++;
    feedback();
    try {
      const result = await post(name, body);
      if (!alive) return;
      if (name === 'end') {
        endLocally();
        return;
      }
      applyLive(result.live);
      if (name === 'verse') {
        const tool = data('bible-tool');
        tool.open = false;
        tool.querySelector('summary').focus({ preventScroll:true });
      }
      const confirmations = {
        approve: 'Participação aprovada.',
        invite: 'Convite enviado.',
        request: 'Pedido enviado ao anfitrião.',
        accept: 'Convite aceito. Você pode escolher seus dispositivos.',
        remove: 'Participante voltou à plateia.',
        mute: 'Microfone do participante silenciado.',
        unmute: 'O participante já pode ligar o microfone.',
      };
      feedback(confirmations[name]);
    } catch (error) {
      handleRoomError(error, 'Não foi possível concluir esta ação.');
    } finally {
      mutationRevision++;
      changing = false;
      if (!publishReady && live?.role !== 'viewer') void heartbeat();
    }
  }

  function getMixer() {
    if (mixer) return mixer;
    const AudioContext = view.AudioContext || view.webkitAudioContext;
    if (!AudioContext) throw new Error('Web Audio indisponível.');
    mixer = createBroadcastMixer(new AudioContext(), doc.createElement('audio'));
    mixer.setMusicLevel(Number(find('[data-level="music"]').value) / 100);
    mixer.setVoiceLevel(Number(find('[data-level="voice"]').value) / 100);
    return mixer;
  }

  function publishMix(current, audioMixer) {
    if (!mixerPublication) {
      const track = audioMixer.track;
      mixerPublication = current.localParticipant.publishTrack(track, { source: Track.Source.Microphone, dtx: false })
        .then(async publication => {
          if (mixer === audioMixer) mixedTrack = publication.track;
          else if (publication.track) await current.localParticipant.unpublishTrack(publication.track);
        })
        .catch(error => {
          if (mixer === audioMixer) mixerPublication = null;
          throw error;
        });
    }
    return mixerPublication;
  }

  async function useStageDevice(name, operation) {
    const allowed = () => live?.role !== 'viewer' && (name !== 'microphone' || !live?.micLocked);
    if (!alive || !connected || !publishReady || busyDevices.has(name) || !allowed()) return;
    const current = room;
    const epoch = mediaEpoch;
    const valid = () => alive && mediaEpoch === epoch && room === current && allowed();
    busyDevices.add(name);
    renderControls();
    feedback();
    try {
      await operation(current, valid);
    } catch (error) {
      if (valid()) feedback(messageFor(error, 'Não foi possível ativar este recurso.'));
    } finally {
      busyDevices.delete(name);
      if (alive) renderControls();
    }
  }

  function toggleMicrophone() {
    return useStageDevice('microphone', async (current, valid) => {
      if (live.role === 'host') {
        if (microphone?.active) {
          mixer.setMicrophone(null);
          microphone = null;
          return;
        }
        const audioMixer = getMixer();
        const capture = view.navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        const [captured, resumed] = await Promise.allSettled([capture, audioMixer.resume()]);
        if (captured.status === 'rejected') throw captured.reason;
        const stream = captured.value;
        try {
          if (resumed.status === 'rejected') throw resumed.reason;
          if (!valid()) {
            stream.getTracks().forEach(track => track.stop());
            return;
          }
          audioMixer.setMicrophone(stream);
          microphone = stream;
          await publishMix(current, audioMixer);
          if (valid()) {
            for (const track of stream.getTracks()) track.addEventListener('ended', renderControls, { once: true });
          }
        } catch (error) {
          if (valid()) {
            audioMixer.setMicrophone(null);
            microphone = null;
          }
          stream.getTracks().forEach(track => track.stop());
          throw error;
        }
        return;
      }

      if (voice) {
        if (voice.isMuted) await voice.unmute();
        else {
          const previous = voice;
          voice = null;
          unpublish(previous);
        }
        return;
      }
      const track = await createLocalAudioTrack({ echoCancellation: true, noiseSuppression: true });
      if (!valid()) {
        track.stop();
        return;
      }
      voice = track;
      try {
        await current.localParticipant.publishTrack(track, { source: Track.Source.Microphone });
        if (!valid()) {
          stopTrack(track);
          await current.localParticipant.unpublishTrack(track);
        }
      } catch (error) {
        stopTrack(track);
        if (voice === track) voice = null;
        throw error;
      }
    });
  }

  function toggleCamera() {
    return useStageDevice('camera', async (current, valid) => {
      if (camera) {
        const previous = camera;
        camera = null;
        detach(previous);
        unpublish(previous);
        return;
      }
      const track = await createLocalVideoTrack();
      if (!valid()) {
        track.stop();
        return;
      }
      camera = track;
      try {
        await current.localParticipant.publishTrack(track, { source: Track.Source.Camera });
        if (valid()) {
          if (camera === track) attach(track, current.localParticipant, true);
        } else {
          stopTrack(track);
          await current.localParticipant.unpublishTrack(track);
        }
      } catch (error) {
        stopTrack(track);
        if (camera === track) camera = null;
        throw error;
      }
    });
  }

  function stopScreenSharing() {
    const previous = screen;
    screen = null;
    detach(previous);
    unpublish(previous);
    if (alive) renderControls();
  }

  function toggleScreenSharing() {
    return useStageDevice('screen', async (current, valid) => {
      if (screen) return stopScreenSharing();
      const [track] = await createLocalScreenTracks({ audio:false });
      if (!valid()) return track.stop();
      screen = track;
      track.mediaStreamTrack.addEventListener('ended', () => {
        if (screen === track) stopScreenSharing();
      }, { once:true });
      try {
        await current.localParticipant.publishTrack(track, { source:Track.Source.ScreenShare });
        if (valid() && screen === track) attach(track, current.localParticipant, true, Track.Source.ScreenShare);
        else await current.localParticipant.unpublishTrack(track);
      } catch (error) {
        if (screen === track) stopScreenSharing();
        throw error;
      }
    });
  }

  function playMusic(track = selectedMusic) {
    if (!track) return;
    return useStageDevice('music', async (current, valid) => {
      const musicUrl = new URL(track.url, view.location.origin);
      if (musicUrl.origin !== view.location.origin || !['http:', 'https:'].includes(musicUrl.protocol)) {
        throw new Error('Endereço externo ao catálogo.');
      }
      selectedMusic = track;
      data('music-transport').hidden = false;
      data('current-music').textContent = [track.title, track.artist].filter(Boolean).join(' · ');
      action('music-toggle').setAttribute('aria-pressed', 'false');
      action('music-toggle').textContent = 'Tocar música';
      const audioMixer = getMixer();
      try {
        await audioMixer.play(musicUrl.href);
        if (!valid()) return;
        await publishMix(current, audioMixer);
        if (!valid()) return;
        action('music-toggle').textContent = 'Pausar música';
        action('music-toggle').setAttribute('aria-pressed', 'true');
      } catch (error) {
        audioMixer.pause();
        throw error;
      }
    });
  }

  function toggleMusic() {
    if (action('music-toggle').getAttribute('aria-pressed') === 'true' && mixer) {
      mixer.pause();
      action('music-toggle').setAttribute('aria-pressed', 'false');
      action('music-toggle').textContent = 'Tocar música';
    } else {
      void playMusic();
    }
  }

  async function share() {
    const url = new URL('/evangelho', view.location.origin);
    url.searchParams.set('live', liveId);
    try {
      if (view.navigator.share) {
        await view.navigator.share({ title: live?.title || 'VozChat', url: url.href });
      } else if (view.navigator.clipboard?.writeText) {
        await view.navigator.clipboard.writeText(url.href);
        feedback('Link da live copiado.');
      } else {
        throw new Error('Área de transferência indisponível.');
      }
    } catch (error) {
      if (!alive || error?.name === 'AbortError') return;
      const field = data('share-link');
      field.hidden = false;
      field.value = url.href;
      field.select();
    }
  }

  function passageCredit(passage) {
    return [passage.reference, passage.translation].filter(Boolean).join(' · ');
  }

  async function search(form) {
    const library = form.dataset.search;
    const container = data(library + '-results');
    const submitted = new view.FormData(form);
    const query = String(submitted.get('q') || '').trim();
    const kind = submitted.get('kind');
    const request = Symbol(library);
    searches.set(library, request);
    container.textContent = 'Buscando…';
    try {
      const params = new URLSearchParams({ q: query });
      if (kind) params.set('kind', kind);
      const result = await api('/api/evangelho/' + library + '?' + params, { method: 'GET' });
      if (!alive || ended || searches.get(library) !== request) return;
      if (library === 'bible' && result.attribution) {
        const { credit, license, source } = result.attribution;
        const note = data('bible-attribution');
        note.textContent = credit || 'Bíblia Livre';
        if (source) {
          const link = doc.createElement('a');
          const target = new URL(source, view.location.origin);
          if (target.protocol === 'https:' || target.protocol === 'http:') {
            link.href = target.href;
            link.target = '_blank';
            link.rel = 'noopener';
            link.textContent = 'Fonte';
            note.append(' · ', link);
          }
        }
        if (license) {
          const link = doc.createElement('a');
          const target = new URL(license, view.location.origin);
          if (target.protocol === 'https:' || target.protocol === 'http:') {
            link.href = target.href;
            link.target = '_blank';
            link.rel = 'noopener';
            link.textContent = 'Licença';
            note.append(' · ', link);
          }
        }
        note.hidden = false;
      }
      const options = library === 'bible' ? result.passages || [] : (result.tracks || []).filter(track => {
        if (!kind) return true;
        const instrumental = /^(instrumental|ambiente|background)$/i.test(track.kind);
        return kind === 'instrumental' ? instrumental : !instrumental;
      });
      container.textContent = options.length ? '' : 'Nenhum resultado encontrado.';
      for (const option of options) {
        const button = doc.createElement('button');
        button.type = 'button';
        if (library === 'bible') {
          button.textContent = passageCredit(option);
          button.addEventListener('click', () => {
            selectedPassage = option;
            data('preview-text').textContent = option.text;
            data('preview-credit').textContent = passageCredit(option);
            data('bible-preview').hidden = false;
          });
        } else {
          button.textContent = [option.title, option.artist].filter(Boolean).join(' · ');
          button.addEventListener('click', () => void playMusic(option));
        }
        container.append(button);
      }
      renderControls();
    } catch (error) {
      if (alive && !ended && searches.get(library) === request) {
        container.textContent = messageFor(error, 'Não foi possível carregar a busca.');
      }
    }
  }

  section.addEventListener('submit', event => {
    if (!event.target.matches('[data-search]')) return;
    event.preventDefault();
    void search(event.target);
  });

  section.addEventListener('input', event => {
    const level = event.target.dataset.level;
    if (level === 'voice') mixer?.setVoiceLevel(Number(event.target.value) / 100);
    if (level === 'music') mixer?.setMusicLevel(Number(event.target.value) / 100);
  });

  section.addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const name = button.dataset.action;
    const profileId = button.dataset.profileId;
    switch (name) {
      case 'exit': exit(); break;
      case 'share': void share(); break;
      case 'connect': void connect(); break;
      case 'sound':
        if (room) {
          const current = room;
          void current.startAudio().then(() => {
            if (alive && room === current) action('sound').hidden = current.canPlaybackAudio;
          }).catch(() => feedback('Toque novamente para ativar o som.'));
        }
        break;
      case 'microphone': void toggleMicrophone(); break;
      case 'camera': void toggleCamera(); break;
      case 'screen': void toggleScreenSharing(); break;
      case 'music-toggle': toggleMusic(); break;
      case 'end': data('end-confirm').hidden = false; button.hidden = true; break;
      case 'cancel-end': data('end-confirm').hidden = true; action('end').hidden = false; break;
      case 'confirm-end': void change('end'); break;
      case 'verse':
        if (selectedPassage) void change('verse', { reference: selectedPassage.reference });
        break;
      case 'clear-verse': void change('verse', { reference: null }); break;
      case 'request':
      case 'accept': void change(name); break;
      case 'mute':
      case 'unmute':
      case 'remove':
      case 'invite':
      case 'approve': if (profileId) void change(name, { profileId }); break;
    }
  });

  const pollTimer = view.setInterval(refresh, pollInterval);
  const heartbeatTimer = view.setInterval(heartbeat, heartbeatInterval);
  void refresh();
  return close;
}

import { randomUUID } from 'node:crypto';

const END_AFTER_MS = 60_000;
const LIVE_ROUTE = /^\/api\/evangelho\/lives(?:\/([^/]+)(?:\/(token|heartbeat|end|request|invite|accept|approve|remove|mute|unmute|verse))?)?$/;
const HOST_ACTIONS = new Set(['end', 'invite', 'approve', 'remove', 'mute', 'unmute', 'verse']);
const BODY_ACTIONS = new Set(['invite', 'approve', 'remove', 'mute', 'unmute', 'verse']);

const micLocked = (live, id) => live.mutedGuests?.includes(id) ?? false;

class LiveError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function liveRoom(id) {
  return 'vozchat-evangelho-' + id;
}

function liveIdentity(id, profileId) {
  return id + ':' + profileId;
}

function roomRole(live, profileId) {
  if (live.host.id === profileId) return 'host';
  return live.guests.includes(profileId) ? 'guest' : 'viewer';
}

export function createLiveApi({
  getState, save, findUser, profile, read, livekit, resolvePassage, now = Date.now, stageLimit = 8,
}) {
  const queue = new Map();
  const presence = new Map();
  const creating = new Set();
  const stageCapacity = Number.isSafeInteger(stageLimit) && stageLimit >= 1 ? stageLimit : 8;

  function rooms() {
    return getState().evangelhoLives ??= [];
  }

  async function serialize(key, work) {
    const pending = (queue.get(key) || Promise.resolve()).catch(() => {}).then(work);
    queue.set(key, pending);
    try {
      return await pending;
    } finally {
      if (queue.get(key) === pending) queue.delete(key);
    }
  }

  function active(live, time) {
    return live.endedAt === null && live.lastHostSeen + END_AFTER_MS > time;
  }

  function card(live) {
    const currentHost = findUser(live.host.id);
    return { id: live.id, title: live.title, host: currentHost ? profile(currentHost) : live.host, createdAt: live.createdAt };
  }

  function list(user) {
    if (!user?.id) return [];
    const time = now();
    return rooms().filter(live => !creating.has(live.id) && active(live, time))
      .map(card).reverse().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  function audience(live, time) {
    const participants = presence.get(live.id);
    if (!participants) return [];
    for (const [id, seen] of participants) {
      if (seen + END_AFTER_MS <= time) participants.delete(id);
    }
    if (participants.size === 0) presence.delete(live.id);
    return [...participants.keys()].filter(id => roomRole(live, id) === 'viewer');
  }

  function profiles(ids) {
    return ids.map(findUser).filter(Boolean).map(profile);
  }

  function detail(live, user) {
    const summary = card(live);
    const role = roomRole(live, user.id);
    const watching = profiles(audience(live, now()));
    return {
      ...summary,
      role,
      verse: live.verse,
      micLocked: micLocked(live, user.id),
      stage: [summary.host, ...profiles(live.guests).map(guest => micLocked(live, guest.id) ? { ...guest, micLocked:true } : guest)],
      audience: role === 'host' ? watching.map(person => live.invites.includes(person.id)
        ? { ...person, invited: true } : person) : watching,
      invited: live.invites.includes(user.id),
      requested: live.requests.includes(user.id),
      ...(role === 'host' ? { requests: profiles(live.requests) } : {}),
    };
  }

  async function create(user, title) {
    if (!livekit.configured) throw new LiveError(503, 'As transmissões ao vivo estão indisponíveis neste ambiente.');
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) {
      throw new LiveError(400, 'Digite um título de até 120 caracteres.');
    }
    return serialize('host:' + user.id, async () => {
      const time = now();
      const collection = rooms();
      if (collection.some(live => live.host.id === user.id && active(live, time))) {
        throw new LiveError(409, 'Este perfil já tem uma live ativa.');
      }
      const live = {
        id: randomUUID(),
        title: title.trim(),
        host: profile(user),
        createdAt: new Date(time).toISOString(),
        lastHostSeen: time,
        endedAt: null,
        closePending: false,
        guests: [],
        requests: [],
        invites: [],
        verse: null,
      };
      creating.add(live.id);
      collection.push(live);
      try {
        await save();
      } catch (err) {
        collection.splice(collection.indexOf(live), 1);
        throw err;
      } finally {
        creating.delete(live.id);
      }
      return detail(live, user);
    });
  }

  async function close(live) {
    if (live.endedAt === null) {
      live.endedAt = now();
      live.closePending = true;
      presence.delete(live.id);
    }
    if (live.closePending) {
      const closure = Promise.allSettled([
        save(),
        livekit.configured ? livekit.close(liveRoom(live.id)) : undefined,
      ]);
      const failure = (await closure).find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
      live.closePending = false;
      try {
        await save();
      } catch (err) {
        live.closePending = true;
        throw err;
      }
    }
  }

  async function reap() {
    const time = now();
    const needsClosure = (live, time) => live.closePending || (live.endedAt === null && !active(live, time));
    const needsWork = (live, time) => needsClosure(live, time) || Boolean(live.pendingRevocations?.length);
    const pending = rooms().filter(live => !creating.has(live.id) && needsWork(live, time));
    for (const live of rooms()) audience(live, time);
    const results = await Promise.allSettled(pending.map(live => serialize(live.id, async () => {
      if (needsClosure(live, now())) await close(live);
      if (live.endedAt === null) {
        for (const profileId of live.pendingRevocations || []) await revokeGuest(live, profileId);
      }
    })));
    const failures = results.filter(result => result.status === 'rejected');
    if (failures.length) throw new AggregateError(failures.map(result => result.reason), 'Falha ao encerrar lives expiradas.');
  }

  async function heartbeat(live, user, role) {
    const room = liveRoom(live.id);
    const identity = liveIdentity(live.id, user.id);
    const connected = livekit.configured && (livekit.connected ? await livekit.connected(room, identity) : true);
    let publishReady = false;
    if (connected) {
      const time = now();
      if (!active(live, time)) throw new LiveError(410, 'Esta live já foi encerrada.');
      if (role !== 'viewer') {
        await livekit.promote(room, identity, { microphone:!micLocked(live, user.id) });
        publishReady = true;
      }
      if (!presence.has(live.id)) presence.set(live.id, new Map());
      presence.get(live.id).set(user.id, time);
      if (role === 'host' && live.lastHostSeen !== time) {
        live.lastHostSeen = time;
        await save();
      }
    }
    return { live: detail(live, user), publishReady };
  }

  function target(live, profileId) {
    if (typeof profileId !== 'string' || !findUser(profileId)) {
      throw new LiveError(404, 'Perfil não encontrado.');
    }
    if (profileId === live.host.id) throw new LiveError(409, 'Este perfil já é o anfitrião.');
    return profileId;
  }

  function addGuest(live, id) {
    if (live.pendingRevocations?.includes(id)) {
      throw new LiveError(409, 'A saída deste perfil do palco ainda está sendo processada.');
    }
    if (live.guests.length + 1 >= stageCapacity) {
      throw new LiveError(409, 'O palco está cheio. Você pode continuar assistindo na plateia.');
    }
    live.guests.push(id);
    live.invites = live.invites.filter(profileId => profileId !== id);
    live.requests = live.requests.filter(profileId => profileId !== id);
  }

  async function revokeGuest(live, profileId) {
    if (live.guests.includes(profileId)) {
      const previousGuests = live.guests;
      const previousRevocations = live.pendingRevocations;
      live.guests = previousGuests.filter(id => id !== profileId);
      live.pendingRevocations = [...(previousRevocations || []), profileId];
      try { await save(); }
      catch (error) {
        live.guests = previousGuests;
        live.pendingRevocations = previousRevocations;
        throw error;
      }
    }
    const pending = live.pendingRevocations;
    if (!pending?.includes(profileId)) return;
    await livekit.restrict(liveRoom(live.id), liveIdentity(live.id, profileId));
    live.pendingRevocations = pending.filter(id => id !== profileId);
    try { await save(); }
    catch (error) {
      live.pendingRevocations = pending;
      throw error;
    }
  }

  async function update(live, user, role, action, body) {
    const previous = { requests:[...live.requests], invites:[...live.invites], guests:[...live.guests], verse:live.verse };
    switch (action) {
      case 'request':
        if (role !== 'viewer' || live.requests.includes(user.id)) return;
        if (!audience(live, now()).includes(user.id)) {
          throw new LiveError(409, 'Entre na transmissão para pedir um lugar no palco.');
        }
        live.requests.push(user.id);
        break;
      case 'invite': {
        const id = target(live, body?.profileId);
        if (live.guests.includes(id) || live.invites.includes(id)) return;
        live.invites.push(id);
        break;
      }
      case 'accept':
        if (role === 'guest') return;
        if (!live.invites.includes(user.id)) throw new LiveError(409, 'Você não tem um convite para o palco.');
        addGuest(live, user.id);
        break;
      case 'approve': {
        const id = target(live, body?.profileId);
        if (live.guests.includes(id)) return;
        if (!live.requests.includes(id)) throw new LiveError(409, 'Este perfil ainda não pediu para participar.');
        addGuest(live, id);
        break;
      }
      case 'remove': {
        return revokeGuest(live, target(live, body?.profileId));
      }
      case 'mute':
      case 'unmute': {
        const id = target(live, body?.profileId);
        if (!live.guests.includes(id)) throw new LiveError(409, 'Este perfil não está no palco.');
        const lock = action === 'mute';
        if (micLocked(live, id) !== lock) {
          const previous = live.mutedGuests || [];
          live.mutedGuests = lock ? [...previous, id] : previous.filter(guest => guest !== id);
          try { await save(); }
          catch (error) { live.mutedGuests = previous; throw error; }
        }
        const room = liveRoom(live.id), identity = liveIdentity(live.id, id);
        if (lock) await livekit.mute(room, identity);
        else if (!livekit.connected || await livekit.connected(room, identity)) {
          await livekit.promote(room, identity, { microphone:true });
        }
        return;
      }
      case 'verse': {
        const reference = body?.reference;
        if (reference === null) {
          live.verse = null;
        } else {
          if (typeof reference !== 'string' || !reference.trim() || reference.length > 160) {
            throw new LiveError(400, 'Escolha uma referência bíblica válida.');
          }
          const passage = await resolvePassage(reference.trim());
          if (!passage) throw new LiveError(404, 'Passagem bíblica não encontrada.');
          const { reference: canonical, text, translation } = passage;
          live.verse = { reference: canonical, text, translation };
        }
        break;
      }
    }
    try { await save(); }
    catch (error) { Object.assign(live, previous); throw error; }
  }

  async function handle({ req, res, url, user, json, error }) {
    const route = LIVE_ROUTE.exec(url.pathname);
    if (!route) return false;
    const [, id, action] = route;
    const method = req.method;
    if (!(method === 'GET' && !action) && !(method === 'POST' && (!id || action))) return false;
    if (!user?.id) {
      error(res, 401, 'Entre na sua conta para acessar as lives.');
      return true;
    }
    try {
      if (!id) {
        if (method === 'GET') {
          json(res, 200, { lives: list(user) });
        } else {
          const body = await read(req);
          json(res, 201, { live: await create(user, body?.title) });
        }
      } else {
        const body = BODY_ACTIONS.has(action) ? await read(req) : undefined;
        await serialize(id, async () => {
          const live = rooms().find(record => record.id === id && !creating.has(record.id));
          if (!live) throw new LiveError(404, 'Live não encontrada.');
          const role = roomRole(live, user.id);
          if (action === 'end' && role === 'host') {
            await close(live);
            json(res, 200, { ok: true });
            return;
          }
          if (!active(live, now())) throw new LiveError(410, 'Esta live já foi encerrada.');
          if (HOST_ACTIONS.has(action) && role !== 'host') {
            throw new LiveError(403, 'Apenas o anfitrião pode realizar esta ação.');
          }
          if (method === 'GET') {
            json(res, 200, { live: detail(live, user) });
          } else if (action === 'token') {
            if (!livekit.configured) throw new LiveError(503, 'As transmissões ao vivo estão indisponíveis neste ambiente.');
            // A replayable join token never carries publishing permission. Only an
            // authenticated heartbeat can grant it to a currently approved profile.
            const { token, url } = await livekit.token({
              room: liveRoom(id), identity: liveIdentity(id, user.id), role: 'viewer', name: user.name,
            });
            json(res, 200, { token, url, role });
          } else if (action === 'heartbeat') {
            json(res, 200, await heartbeat(live, user, role));
          } else {
            await update(live, user, role, action, body);
            json(res, 200, { live: detail(live, user) });
          }
        });
      }
    } catch (err) {
      if (err instanceof LiveError) error(res, err.status, err.message);
      else if (err instanceof SyntaxError) error(res, 400, 'Dados da solicitação inválidos.');
      else error(res, 503, 'Não foi possível concluir a ação na live. Tente novamente.');
    }
    return true;
  }

  return { handle, list, reap };
}

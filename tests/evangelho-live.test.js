import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createLiveApi } from '../evangelho-live.js';

const host = { id: 'host', name: 'Ana', publicId: '10', avatarUrl: '/avatar/10' };
const otherProfile = { id: 'other-profile', ownerId: host.id, name: 'Outra Ana', publicId: '11' };
const guest = { id: 'guest', name: 'Ben', publicId: '12' };
const viewer = { id: 'viewer', name: 'Cris', publicId: '13' };
const urlBase = '/api/evangelho/lives';

function setup(options = {}) {
  const state = {};
  let time = Date.parse('2026-12-03T18:00:00Z');
  const people = [host, otherProfile, guest, viewer];
  const connections = new Map();
  const closedRooms = new Set();
  const credentials = new Map();
  let writes = 0;
  let nextToken = 0;
  const adapter = {
    configured: true,
    async token({ room, identity, role }) {
      const token = String(++nextToken);
      credentials.set(token, { room, identity, canPublish: role !== 'viewer' });
      return { token, url: 'wss://example.invalid' };
    },
    async connected(room, identity) {
      return connections.get(identity)?.room === room;
    },
    async promote(room, identity, { microphone = true } = {}) {
      const connection = connections.get(identity);
      if (connection?.room !== room) throw new Error('participant absent');
      connection.canPublish = true;
      connection.canPublishMicrophone = microphone;
    },
    async restrict(room, identity) {
      const connection = connections.get(identity);
      if (connection?.room === room) connection.canPublish = false;
    },
    async mute(room, identity) {
      const connection = connections.get(identity);
      if (connection?.room === room) Object.assign(connection, { muted:true, canPublishMicrophone:false });
    },
    async close(room) {
      closedRooms.add(room);
      for (const [identity, connection] of connections) {
        if (connection.room === room) connections.delete(identity);
      }
    },
    ...options.livekit,
  };

  const api = createLiveApi({
    getState: () => state,
    save: options.save ? () => options.save(state) : async () => { writes++; },
    findUser: id => people.find(person => person.id === id),
    profile: ({ id, name, publicId, avatarUrl }) => ({ id, name, publicId, avatarUrl: avatarUrl || null }),
    read: async req => req.body,
    livekit: adapter,
    resolvePassage: async reference => reference === 'Jo 3:16'
      ? { reference: 'João 3:16', text: 'Uma passagem autorizada.', translation: 'Tradução da comunidade' }
      : null,
    now: () => time,
    stageLimit: options.stageLimit,
  });

  async function request(method, suffix, user, body = {}) {
    const response = {};
    response.handled = await api.handle({
      req: { method, body },
      res: {},
      url: new URL(urlBase + suffix, 'https://vozchat.example'),
      user,
      json: (_res, status, data) => Object.assign(response, { status, data }),
      error: (_res, status, error) => Object.assign(response, { status, data: { error } }),
    });
    return response;
  }

  async function create(user = host, title = 'Oração e comunhão') {
    const result = await request('POST', '', user, { title });
    assert.equal(result.status, 201, result.data?.error);
    return result.data.live;
  }

  function join(token) {
    const credential = credentials.get(token);
    assert.ok(credential);
    const connection = { ...credential };
    connections.set(connection.identity, connection);
    return connection;
  }

  async function connect(id, person) {
    const response = await request('POST', '/' + id + '/token', person, { role: 'host', room: 'wrong-room' });
    assert.equal(response.status, 200, response.data?.error);
    const connection = join(response.data.token);
    if (response.data.role === 'viewer') {
      const heartbeat = await request('POST', '/' + id + '/heartbeat', person);
      assert.equal(heartbeat.data.publishReady, false);
    }
    return { ...response.data, connection };
  }

  return {
    api, request, create, connect, join, adapter, closedRooms,
    advance: duration => { time += duration; },
    disconnect: connection => connections.delete(connection.identity),
    writes: () => writes,
  };
}

test('authenticated room discovery allows separate active profiles while concurrent duplicates conflict', async () => {
  const { api, request, writes } = setup();
  assert.equal((await request('GET', '', null)).status, 401);
  assert.equal((await request('POST', '', null, { title: 'Sem sessão' })).status, 401);
  assert.equal((await request('POST', '', host, { title: '   ' })).status, 400);

  const results = await Promise.all([
    request('POST', '', host, { title: ' Oração ' }),
    request('POST', '', host, { title: 'Duplicada' }),
    request('POST', '', otherProfile, { title: 'Louvor' }),
  ]);
  assert.deepEqual(results.map(result => result.status), [201, 409, 201]);
  const feed = api.list(viewer);
  assert.equal(feed.length, 2);
  const first = feed.find(live => live.host.id === host.id);
  const second = feed.find(live => live.host.id === otherProfile.id);
  assert.ok(second);
  assert.notEqual(first.id, second.id);
  assert.deepEqual(first, {
    id: first.id, title: 'Oração', host, createdAt: '2026-12-03T18:00:00.000Z',
  });
  assert.equal((await request('POST', '/' + first.id + '/token', null)).status, 401);
  assert.equal((await request('POST', '/' + first.id + '/end', otherProfile)).status, 403);
  assert.deepEqual((await request('GET', '', viewer)).data.lives, feed);
  assert.equal(writes(), 2);
});

test('unconfigured media prevents room creation but preserves normal discovery', async () => {
  const { request } = setup({ livekit: { configured: false } });
  assert.equal((await request('POST', '', host, { title: 'Oração' })).status, 503);
  assert.deepEqual((await request('GET', '', viewer)).data, { lives: [] });
});

test('invitations require the recipient to consent and stage requests are visible only to the host', async () => {
  const { create, connect, request } = setup();
  const live = await create();
  const path = '/' + live.id;
  await connect(live.id, guest);
  await connect(live.id, viewer);
  assert.equal((await request('POST', path + '/invite', guest, { profileId: viewer.id })).status, 403);
  assert.equal((await request('POST', path + '/invite', host, { profileId: 'missing' })).status, 404);

  assert.equal((await request('POST', path + '/invite', host, { profileId: guest.id })).status, 200);
  const invited = (await request('GET', path, guest)).data.live;
  assert.equal(invited.invited, true);
  assert.equal(invited.role, 'viewer');
  const viewerDetail = (await request('GET', path, viewer)).data.live;
  assert.equal(viewerDetail.invited, false);
  assert.equal(viewerDetail.audience.find(person => person.id === guest.id).invited, undefined);
  const hostDetail = (await request('GET', path, host)).data.live;
  assert.equal(hostDetail.audience.find(person => person.id === guest.id).invited, true);
  assert.equal((await request('POST', path + '/accept', viewer, { profileId: guest.id })).status, 409);
  assert.equal((await request('POST', path + '/accept', guest)).data.live.role, 'guest');

  assert.equal((await request('POST', path + '/request', viewer)).data.live.requested, true);
  assert.equal((await request('GET', path, guest)).data.live.requests, undefined);
  assert.deepEqual((await request('GET', path, host)).data.live.requests.map(person => person.id), [viewer.id]);
  assert.equal((await request('POST', path + '/approve', host, { profileId: otherProfile.id })).status, 409);
  const approved = await request('POST', path + '/approve', host, { profileId: viewer.id });
  assert.deepEqual(approved.data.live.stage.map(person => person.id), [host.id, guest.id, viewer.id]);
  assert.deepEqual(approved.data.live.requests, []);
});

test('stage capacity leaves both kinds of consent available for retry as audience', async () => {
  const { create, connect, request } = setup({ stageLimit: 2 });
  const live = await create();
  const path = '/' + live.id;
  await connect(live.id, guest);
  await connect(live.id, viewer);
  await request('POST', path + '/invite', host, { profileId: guest.id });
  await request('POST', path + '/accept', guest);
  await request('POST', path + '/invite', host, { profileId: viewer.id });
  await request('POST', path + '/request', viewer);
  assert.equal((await request('POST', path + '/accept', viewer)).status, 409);
  assert.equal((await request('POST', path + '/approve', host, { profileId: viewer.id })).status, 409);
  assert.equal((await request('GET', path, viewer)).data.live.role, 'viewer');
  assert.equal((await request('GET', path, viewer)).data.live.invited, true);
  assert.equal((await request('POST', path + '/remove', host, { profileId: guest.id })).status, 200);
  assert.equal((await request('POST', path + '/accept', viewer)).data.live.role, 'guest');
});

test('removal revokes active publishing and a previously issued token can only reenter as a spectator', async () => {
  const { create, connect, join, request } = setup();
  const live = await create();
  const path = '/' + live.id;
  const ownerSession = await connect(live.id, host);
  assert.equal(ownerSession.role, 'host');
  assert.equal(ownerSession.connection.canPublish, false);
  assert.equal((await request('POST', path + '/heartbeat', host)).data.publishReady, true);
  assert.equal(ownerSession.connection.canPublish, true);
  await connect(live.id, guest);
  await request('POST', path + '/request', guest);
  await request('POST', path + '/approve', host, { profileId: guest.id });

  const stageSession = await connect(live.id, guest);
  assert.equal(stageSession.role, 'guest');
  assert.equal(stageSession.connection.canPublish, false);
  assert.equal((await request('POST', path + '/heartbeat', guest)).data.publishReady, true);
  assert.equal(stageSession.connection.canPublish, true);
  await request('POST', path + '/mute', host, { profileId: guest.id });
  assert.equal(stageSession.connection.muted, true);

  await request('POST', path + '/remove', host, { profileId: guest.id });
  assert.equal(stageSession.connection.canPublish, false);
  const replay = join(stageSession.token);
  const heartbeat = (await request('POST', path + '/heartbeat', guest, { role: 'guest' })).data;
  assert.equal(heartbeat.publishReady, false);
  assert.equal(heartbeat.live.role, 'viewer');
  assert.equal(replay.canPublish, false);
  assert.equal((await request('POST', path + '/token', guest)).data.role, 'viewer');
});

test('publishing authorization serializes with an in-flight host removal', async () => {
  let beginGrant;
  let finishGrant;
  const started = new Promise(resolve => { beginGrant = resolve; });
  const grantBarrier = new Promise(resolve => { finishGrant = resolve; });
  const context = setup();
  const promote = context.adapter.promote;
  context.adapter.promote = async (room, identity) => {
    beginGrant();
    await grantBarrier;
    await promote(room, identity);
  };
  const live = await context.create();
  const path = '/' + live.id;
  const session = await context.connect(live.id, guest);
  await context.request('POST', path + '/request', guest);
  await context.request('POST', path + '/approve', host, { profileId: guest.id });

  const heartbeat = context.request('POST', path + '/heartbeat', guest);
  await started;
  const removal = context.request('POST', path + '/remove', host, { profileId: guest.id });
  finishGrant();
  await Promise.all([heartbeat, removal]);
  assert.equal(session.connection.canPublish, false);
  assert.equal((await context.request('GET', path, guest)).data.live.role, 'viewer');
});

test('only the host can lock a guest microphone across reconnection, without removing the guest', async () => {
  const { create, connect, request, disconnect } = setup();
  const live = await create();
  const route = '/' + live.id;
  await connect(live.id, guest);
  await request('POST', route + '/request', guest);
  await request('POST', route + '/approve', host, { profileId:guest.id });
  const original = await connect(live.id, guest);
  assert.equal((await request('POST', route + '/mute', guest, { profileId:guest.id })).status, 403);
  assert.equal((await request('POST', route + '/mute', host, { profileId:guest.id })).status, 200);
  disconnect(original.connection);
  const rejoined = await connect(live.id, guest);
  const muted = await request('POST', route + '/heartbeat', guest);
  assert.equal(muted.data.live.role, 'guest');
  assert.equal(muted.data.live.micLocked, true);
  assert.equal(rejoined.connection.canPublish, true);
  assert.equal(rejoined.connection.canPublishMicrophone, false);
  assert.equal((await request('POST', route + '/unmute', host, { profileId:guest.id })).status, 200);
  assert.equal((await request('POST', route + '/heartbeat', guest)).data.live.micLocked, false);
  assert.equal(rejoined.connection.canPublishMicrophone, true);
});

test('a failed stage removal can be retried and is persisted before success', async () => {
  let failWrite = false;
  let savedStage = [];
  const { create, connect, request } = setup({ save: async state => {
    if (failWrite) { failWrite = false; throw new Error('database unavailable'); }
    savedStage = [...state.evangelhoLives[0].guests];
  } });
  const live = await create();
  const route = '/' + live.id;
  await connect(live.id, guest);
  await request('POST', route + '/request', guest);
  await request('POST', route + '/approve', host, { profileId: guest.id });
  failWrite = true;
  assert.equal((await request('POST', route + '/remove', host, { profileId: guest.id })).status, 503);
  assert.deepEqual(savedStage, [guest.id]);
  assert.equal((await request('POST', route + '/remove', host, { profileId: guest.id })).status, 200);
  assert.deepEqual(savedStage, []);
  assert.equal((await request('GET', route, guest)).data.live.role, 'viewer');
});

test('host reconnects during grace, while an unaffiliated heartbeat cannot prevent expiry', async () => {
  const { create, connect, request, advance, disconnect, api, closedRooms } = setup();
  const live = await create();
  const path = '/' + live.id;
  const ownerSession = await connect(live.id, host);
  assert.equal((await request('POST', path + '/heartbeat', host)).data.publishReady, true);
  await connect(live.id, guest);

  advance(5_000);
  disconnect(ownerSession.connection);
  advance(40_000);
  assert.equal((await request('POST', path + '/heartbeat', host)).data.publishReady, false);
  const reconnect = await connect(live.id, host);
  assert.equal((await request('POST', path + '/heartbeat', host)).data.publishReady, true);
  advance(59_999);
  disconnect(reconnect.connection);
  await request('POST', path + '/heartbeat', host);
  await request('POST', path + '/heartbeat', guest);
  assert.equal(api.list(viewer).length, 1);
  advance(1);

  await api.reap();
  assert.deepEqual(api.list(viewer), []);
  assert.equal(closedRooms.has(reconnect.connection.room), true);
  assert.equal((await request('POST', path + '/token', host)).status, 410);
  await create();
});

test('host closure stops their live without affecting another host', async () => {
  const { create, connect, request, api, closedRooms } = setup();
  const live = await create();
  await create(otherProfile);
  const session = await connect(live.id, host);
  assert.equal((await request('POST', '/' + live.id + '/end', guest)).status, 403);
  assert.deepEqual((await request('POST', '/' + live.id + '/end', host)).data, { ok: true });
  assert.deepEqual(api.list(viewer).map(card => card.host.id), [otherProfile.id]);
  assert.equal(closedRooms.has(session.connection.room), true);
  assert.equal((await request('GET', '/' + live.id, guest)).status, 410);
});

test('the canonical passage remains available to a later viewer until the host clears it', async () => {
  const { create, request } = setup();
  const live = await create();
  const path = '/' + live.id;
  assert.equal((await request('POST', path + '/verse', guest, { reference: 'Jo 3:16' })).status, 403);
  assert.equal((await request('POST', path + '/verse', host, { reference: 'No 9:16' })).status, 404);
  const result = await request('POST', path + '/verse', host, { reference: 'Jo 3:16', text: 'injected content' });
  assert.equal(result.status, 200);
  assert.deepEqual((await request('GET', path, viewer)).data.live.verse, {
    reference: 'João 3:16', text: 'Uma passagem autorizada.', translation: 'Tradução da comunidade',
  });
  await request('POST', path + '/verse', host, { reference: null });
  assert.equal((await request('GET', path, viewer)).data.live.verse, null);
});

test('a failed creation does not reserve the profile or advertise an uncommitted live', async () => {
  let attempts = 0;
  const { api, request, create } = setup({
    save: async () => {
      attempts++;
      if (attempts === 1) throw new Error('storage unavailable');
    },
  });
  assert.equal((await request('POST', '', host, { title: 'Falha' })).status, 503);
  assert.deepEqual(api.list(viewer), []);
  await create();
  assert.equal(api.list(viewer).length, 1);
});

test('an end that fails remotely rejects further admission and retries closure', async () => {
  let attempts = 0;
  const { api, create, connect, request } = setup({
    livekit: {
      async close() {
        attempts++;
        if (attempts === 1) throw new Error('media service unavailable');
      },
    },
  });
  const live = await create();
  const path = '/' + live.id;
  await connect(live.id, host);
  assert.equal((await request('POST', path + '/end', host)).status, 503);
  assert.deepEqual(api.list(viewer), []);
  assert.equal((await request('POST', path + '/token', host)).status, 410);
  await api.reap();
  assert.equal(attempts, 2);
});

test('closing the media room still runs if persisting the ended state fails', async () => {
  let writes = 0;
  const { create, connect, request, api, closedRooms } = setup({
    save: async () => {
      writes++;
      if (writes === 2) throw new Error('storage unavailable');
    },
  });
  const live = await create();
  const session = await connect(live.id, host);
  assert.equal((await request('POST', '/' + live.id + '/end', host)).status, 503);
  assert.equal(closedRooms.has(session.connection.room), true);
  assert.deepEqual(api.list(viewer), []);
  await api.reap();
  assert.equal((await request('POST', '/' + live.id + '/end', host)).status, 200);
});

import assert from 'node:assert/strict';
import {execFile, spawnSync} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import http from 'node:http';
import {tmpdir} from 'node:os';
import {Readable} from 'node:stream';
import {join} from 'node:path';
import {test} from 'node:test';
import {promisify} from 'node:util';

const run = promisify(execFile);
const mediaTools = ['ffmpeg', 'ffprobe'].every(command => spawnSync(command, ['-version']).status === 0);
const route = '/api/evangelho/clips';
const ana = {id:'ana', name:'Ana', publicId:'10', avatarUrl:null};
const secondary = {id:'secondary', ownerId:'ana', name:'Estúdio', publicId:'12', avatarUrl:null};

async function harness(t, options = {}) {
  const {createClipsApi} = await import('../evangelho-clips.js');
  const dataDir = await mkdtemp(join(tmpdir(), 'evangelho-test-'));
  const state = {};
  let savedState;
  const users = new Map([[ana.id, ana], [secondary.id, secondary]]);
  function json(res, status, value) {
    res.writeHead(status, {'Content-Type':'application/json'});
    res.end(JSON.stringify(value));
  }
  const api = createClipsApi({
    getState:() => state,
    save:async () => { savedState = structuredClone(state); },
    findUser:id => users.get(id),
    profile:user => user,
    dataDir,
    ...options,
  });
  const server = http.createServer((req, res) => {
    const user = users.get(req.headers['x-test-user']);
    if (!user) return json(res, 401, {error:'Sessão necessária.'});
    return api.handle({
      req, res, url:new URL(req.url, 'http://localhost'), user, json,
      error:(res, status, error) => json(res, status, {error}),
    }).catch(error => {
      res.destroy();
      throw error;
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, {recursive:true, force:true});
  });
  function call(path = route, {user = ana.id, headers, ...options} = {}) {
    return fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      ...options, headers:{'X-Test-User':user, ...headers},
    });
  }
  return {api, call, dataDir, state, users, saved:() => savedState};
}

async function fixture(directory, duration, audio = false) {
  const file = join(directory, 'fixture.webm');
  const args = ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=64x48:rate=10'];
  if (audio) args.push('-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000');
  await run('ffmpeg', [...args, '-t', String(duration), '-c:v', 'libvpx-vp9', '-threads', '1', '-y', file]);
  return await readFile(file);
}

function upload(call, body, headers = {}) {
  return call(route, {method:'POST', body, headers:{
    'Content-Type':'video/webm',
    'X-Clip-Title':encodeURIComponent('Oração da manhã'),
    'X-Clip-Caption':encodeURIComponent('Salmo 23'),
    ...headers,
  }});
}

test('keeps uploads disabled without a configured store', async t => {
  const {call, state} = await harness(t);
  const response = await call();
  assert.equal(response.status, 200);
  const catalog = await response.json();
  assert.deepEqual(catalog.clips, []);
  assert.equal(catalog.uploadEnabled, false);
  assert.ok(catalog.maxBytes > 0);
  assert.equal((await upload(call, Buffer.from('clip'))).status, 503);
  assert.deepEqual(state, {});
});

test('clips survive saved metadata reload and can be streamed in authenticated byte ranges', {skip:!mediaTools}, async t => {
  const {api, call, dataDir, saved, state, users} = await harness(t, {allowLocal:true});
  const catalog = await (await call()).json();
  assert.equal(catalog.uploadEnabled, true);

  const uploaded = await upload(call, await fixture(dataDir, 0.8, true));
  assert.equal(uploaded.status, 201, await uploaded.clone().text());
  const {clip} = await uploaded.json();
  assert.equal(clip.title, 'Oração da manhã');
  assert.equal(clip.caption, 'Salmo 23');
  assert.deepEqual(clip.owner, ana);
  assert.ok(clip.duration > 0 && clip.duration < 2);
  assert.equal(clip.mediaUrl, `${route}/${clip.id}/media`);

  Object.assign(state, saved());
  assert.deepEqual(api.list(), [clip]);
  users.set(ana.id, {...ana, name:'Ana Maria'});
  assert.equal(api.list()[0].owner.name, 'Ana Maria');

  assert.equal((await call(clip.mediaUrl, {user:'unknown'})).status, 401);
  const full = await call(clip.mediaUrl);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-type'), 'video/mp4');
  assert.equal(full.headers.get('cache-control'), 'private, no-store');
  const bytes = Buffer.from(await full.arrayBuffer());
  assert.equal(bytes.subarray(4, 8).toString(), 'ftyp');

  const normalized = join(dataDir, 'evangelho-media', 'clips', clip.id + '.mp4');
  const {stdout} = await run('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_name,pix_fmt', '-of', 'json', normalized,
  ]);
  assert.deepEqual(JSON.parse(stdout).streams, [{codec_name:'h264', pix_fmt:'yuv420p'}, {codec_name:'aac'}]);

  for (const [range, offset, length] of [
    ['bytes=7-12', 7, 6],
    ['bytes=-3', bytes.length - 3, 3],
    ['bytes=5-', 5, bytes.length - 5],
  ]) {
    const response = await call(clip.mediaUrl, {user:secondary.id, headers:{Range:range}});
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), `bytes ${offset}-${offset + length - 1}/${bytes.length}`);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes.subarray(offset, offset + length));
  }

  const head = await call(clip.mediaUrl, {method:'HEAD', headers:{Range:'bytes=0-4'}});
  assert.equal(head.status, 206);
  assert.equal(head.headers.get('content-length'), '5');
  assert.equal(await head.text(), '');

  const invalid = await call(clip.mediaUrl, {headers:{Range:`bytes=${bytes.length}-`}});
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), `bytes */${bytes.length}`);

  assert.equal((await call(`${route}/${clip.id}`, {method:'DELETE', user:secondary.id})).status, 403);
  assert.deepEqual(api.list().map(item => item.id), [clip.id]);
  assert.equal((await call(`${route}/${clip.id}`, {method:'DELETE'})).status, 204);
  assert.deepEqual(api.list(), []);
  assert.equal((await call(clip.mediaUrl)).status, 404);
  await assert.rejects(readFile(normalized), {code:'ENOENT'});
});

test('rejects invalid video and media longer than 90 seconds before publication', {skip:!mediaTools}, async t => {
  const {api, call, dataDir, saved} = await harness(t, {allowLocal:true});
  const invalid = await upload(call, Buffer.from('not a video'));
  assert.equal(invalid.status, 422);
  assert.match((await invalid.json()).error, /vídeo/i);
  const long = await upload(call, await fixture(dataDir, 91));
  assert.equal(long.status, 422);
  assert.match((await long.json()).error, /90 segundos/i);
  assert.deepEqual(api.list(), []);
  assert.equal(saved(), undefined);
});

test('leaves the collection unchanged when normalized media metadata cannot be saved', {skip:!mediaTools}, async t => {
  const stored = new Map();
  const {api, call, dataDir} = await harness(t, {
    objectStore:{
      put:async (key, filename) => { stored.set(key, await readFile(filename)); },
      open:async () => { throw Error('Unexpected media read'); },
      remove:async key => { stored.delete(key); },
    },
    save:async () => { throw Error('Persistence unavailable'); },
  });
  assert.equal((await upload(call, await fixture(dataDir, 0.3))).status, 503);
  assert.deepEqual(api.list(), []);
  assert.equal(stored.size, 0);
});

test('a media deletion can be retried by its owner after an ambiguous storage failure', {skip:!mediaTools}, async t => {
  const stored = new Map();
  let interrupted = true;
  const {api, call, dataDir, saved, state} = await harness(t, {
    objectStore:{
      put:async (key, filename) => { stored.set(key, await readFile(filename)); },
      open:async (key, {start, end}) => {
        const bytes = stored.get(key);
        if (!bytes) throw Object.assign(Error('Object missing'), {code:'ENOENT'});
        return Readable.from(bytes.subarray(start, end === undefined ? undefined : end + 1));
      },
      remove:async key => {
        stored.delete(key);
        if (interrupted) {
          interrupted = false;
          throw Error('Connection lost while deleting the object');
        }
      },
    },
  });
  const uploaded = await upload(call, await fixture(dataDir, 0.3));
  assert.equal(uploaded.status, 201);
  const {clip} = await uploaded.json();
  const media = await call(clip.mediaUrl, {headers:{Range:'bytes=4-7'}});
  assert.equal(media.status, 206);
  assert.equal(await media.text(), 'ftyp');

  const resource = route + '/' + clip.id;
  assert.equal((await call(resource, {method:'DELETE'})).status, 503);
  Object.assign(state, saved());
  assert.deepEqual(api.list(), []);
  assert.equal((await call(clip.mediaUrl)).status, 404);
  assert.equal((await call(resource, {method:'DELETE', user:secondary.id})).status, 403);
  assert.equal((await call(resource, {method:'DELETE'})).status, 204);
  assert.equal((await call(resource, {method:'DELETE'})).status, 404);
});

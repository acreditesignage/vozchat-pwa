import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

async function start(t, enabled) {
  const listener = net.createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  listener.close();
  await once(listener, 'close');
  const data = await mkdtemp(path.join(os.tmpdir(), 'vozchat-evangelho-'));
  const server = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(port), DATA_DIR: data, DATABASE_URL: '',
      VOZCHAT_DATABASE_URL: '', NODE_ENV: 'test', EVANGELHO_ENABLED: enabled ? '1' : '0',
      LIVEKIT_URL: '', LIVEKIT_API_KEY: '', LIVEKIT_API_SECRET: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const closed = once(server, 'exit');
  t.after(async () => {
    server.kill();
    await closed;
    await rm(data, { recursive: true, force: true });
  });
  let stderr = '';
  server.stderr.on('data', chunk => { stderr += chunk; });
  const request = (route, options) => fetch(`http://127.0.0.1:${port}${route}`, options);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) assert.fail(`VozChat encerrou durante o teste: ${stderr}`);
    if (await request('/api/health').then(res => res.ok, () => false)) return request;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail(`VozChat não iniciou: ${stderr}`);
}

test('a opção de produção libera o feed e mantém o chat e seus links', async t => {
  const request = await start(t, true);
  assert.match(await (await request('/app')).text(), /evangelho\.js/);
  assert.match(await (await request('/evangelho?live=4b8c01c9-dc80-4d20-894c-7b673829fadd')).text(), /evangelho\.js/);
  for (const route of ['/chat', '/app?join=convite', '/app?open=conversa']) {
    assert.match(await (await request(route)).text(), /\/app\.js/);
  }
});

test('perfil, Bíblia e áudio exigem sessão e entregam conteúdo verificável', async t => {
  const request = await start(t, false);
  assert.match(await (await request('/app')).text(), /\/app\.js/);
  const path = '/api/evangelho/bible?q=' + encodeURIComponent('João 3:16');
  assert.equal((await request(path)).status, 401);
  const signup = await request('/api/register', { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Perfil da live', password: 'uma-senha-forte' }) });
  assert.equal(signup.status, 201);
  const { user } = await signup.json();
  const headers = { Cookie: signup.headers.get('set-cookie').split(';')[0] };
  const { profile } = await (await request('/api/evangelho/profiles/' + user.publicId, { headers })).json();
  assert.deepEqual(Object.keys(profile).sort(), ['avatarUrl', 'id', 'name', 'publicId']);
  assert.equal(profile.name, 'Perfil da live');
  const response = await request(path, { headers });
  assert.equal(response.status, 200);
  const { passages } = await response.json();
  assert.equal(passages[0].reference, 'João 3:16');
  assert.match(passages[0].text, /Deus/i);
  assert.ok(passages[0].translation);
  const { tracks } = await (await request('/api/evangelho/music', { headers })).json();
  assert.ok(tracks.length >= 2);
  assert.equal((await request(tracks[0].url)).status, 401);
  const track = await request(tracks[0].url, { headers });
  assert.equal(track.status, 200);
  assert.match(track.headers.get('content-type'), /^audio\//);
  assert.ok((await track.arrayBuffer()).byteLength > 1000);
});

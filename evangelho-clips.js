import {execFile, spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import {copyFile, mkdir, mkdtemp, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {promisify} from 'node:util';

const exec = promisify(execFile);
const ROUTE = '/api/evangelho/clips';
const MAX_BYTES = 100 * 1024 * 1024;
const MAX_SECONDS = 90;
const MAX_UPLOADS = 2;
const OUTPUT_FRAME_SECONDS = 1 / 30;
const MP4 = 'video/mp4';
const inputOptions = [
  '-protocol_whitelist', 'file',
  '-format_whitelist', 'mov,matroska,webm',
  '-max_alloc', String(256 * 1024 * 1024),
];

class ClipError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function localStore(directory) {
  return {
    async put(key, filename) {
      const target = join(directory, key);
      await mkdir(dirname(target), {recursive:true, mode:0o700});
      await copyFile(filename, target);
    },
    async open(key, {start, end, signal}) {
      const target = join(directory, key);
      await stat(target);
      return createReadStream(target, {start, end, signal});
    },
    async remove(key) {
      await rm(join(directory, key), {force:true});
    },
  };
}

function clipText(value, label, max) {
  let text;
  try {
    text = decodeURIComponent(value || '').trim();
  } catch {
    throw new ClipError(400, `${label} com formato inválido.`);
  }
  if ([...text].length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) {
    throw new ClipError(400, `${label} deve ter até ${max} caracteres e conter apenas texto.`);
  }
  return text;
}

function executable(command) {
  return spawnSync(command, ['-version'], {stdio:'ignore', timeout:3000}).status === 0;
}

async function receive(req, filename, signal) {
  let bytes = 0;
  const limit = new Transform({
    transform(chunk, _encoding, done) {
      bytes += chunk.length;
      if (bytes > MAX_BYTES) {
        done(new ClipError(413, 'O vídeo deve ter até 100 MB.'));
      } else {
        done(null, chunk);
      }
    },
  });

  // Keep the request socket outside the pipeline so an oversized body can receive a 413.
  const fail = error => limit.destroy(error);
  req.once('error', fail);
  const writing = pipeline(limit, createWriteStream(filename, {flags:'wx'}), {
    signal:AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
  });
  req.pipe(limit);
  try {
    await writing;
  } catch (err) {
    if (err.name === 'AbortError' && !signal.aborted) {
      throw new ClipError(408, 'O envio demorou demais. Tente novamente com uma conexão estável.');
    }
    throw err;
  } finally {
    req.unpipe(limit);
    req.removeListener('error', fail);
  }
  if (!bytes) throw new ClipError(400, 'Escolha um arquivo de vídeo para enviar.');
}

async function inspect(command, filename, signal) {
  const {stdout} = await exec(command, [
    '-v', 'error', ...inputOptions, '-show_entries',
    'format=duration:stream=index,codec_type,width,height,duration:stream_disposition=attached_pic',
    '-of', 'json', filename,
  ], {signal, timeout:15_000, maxBuffer:256 * 1024, killSignal:'SIGKILL'});
  const {format, streams = []} = JSON.parse(stdout);
  const video = streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  const audio = streams.find(stream => stream.codec_type === 'audio');
  const durations = [format?.duration, video?.duration, audio?.duration]
    .map(Number).filter(duration => Number.isFinite(duration) && duration > 0);
  const duration = Math.max(0, ...durations);
  if (!duration || !video?.width || !video.height || video.width > 8192 || video.height > 8192 ||
      video.width * video.height > 35_000_000) {
    throw new ClipError(422, 'Envie um vídeo MP4, MOV ou WebM com duração e resolução válidas.');
  }
  return {duration, videoIndex:video.index, audioIndex:audio?.index};
}

async function normalize({ffmpeg, ffprobe}, source, output, signal) {
  let duration;
  try {
    const input = await inspect(ffprobe, source, signal);
    if (input.duration > MAX_SECONDS) {
      throw new ClipError(422, 'O vídeo deve ter até 90 segundos.');
    }

    const audio = input.audioIndex === undefined ? [] : ['-map', `0:${input.audioIndex}`];
    await exec(ffmpeg, [
      '-v', 'error', '-nostdin', '-xerror', ...inputOptions, '-threads', '2', '-i', source,
      '-map', `0:${input.videoIndex}`, ...audio, '-map_metadata', '-1', '-map_chapters', '-1',
      '-t', String(MAX_SECONDS + 1), '-filter_threads', '1',
      '-vf', 'scale=w=min(1280\\,iw):h=min(1280\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2,fps=30,setsar=1',
      '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-profile:v', 'main',
      '-level:v', '4.0', '-pix_fmt', 'yuv420p', '-crf', '23', '-maxrate', '4M', '-bufsize', '8M',
      '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000',
      '-movflags', '+faststart', output,
    ], {signal, timeout:150_000, maxBuffer:256 * 1024, killSignal:'SIGKILL'});

    ({duration} = await inspect(ffprobe, output, signal));
    if (duration > MAX_SECONDS + OUTPUT_FRAME_SECONDS + 0.001) {
      throw new ClipError(422, 'O vídeo deve ter até 90 segundos.');
    }
  } catch (err) {
    if (signal.aborted || err instanceof ClipError) throw err;
    if (err.code === 'ENOENT') {
      throw new ClipError(503, 'O processamento de vídeos está indisponível.');
    }
    if (err.killed) {
      throw new ClipError(422, 'O vídeo demorou demais para processar. Tente um arquivo menor.');
    }
    throw new ClipError(422, 'Não foi possível processar o vídeo. Exporte em MP4, MOV ou WebM e tente novamente.');
  }

  const {size} = await stat(output);
  if (size > MAX_BYTES) throw new ClipError(413, 'O vídeo processado ultrapassou o limite de 100 MB.');
  return {duration:Math.min(MAX_SECONDS, duration), size};
}

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;

  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start >= size || end < start) return null;
  return {start, end};
}

/**
 * Object store adapter: put(key, filename, {size, contentType, signal}), open(key, {start, end, signal})
 * returning a Node Readable, and idempotent remove(key). Range endpoints are inclusive; absent
 * endpoints request the full object. An absent object should report ENOENT.
 */
export function createClipsApi({
  getState, save, findUser, profile, dataDir, objectStore, allowLocal = false,
  ffmpeg = 'ffmpeg', ffprobe = 'ffprobe',
}) {
  const storage = objectStore || (allowLocal && dataDir && localStore(join(dataDir, 'evangelho-media')));
  const uploadEnabled = Boolean(storage && executable(ffmpeg) && executable(ffprobe));
  const publishing = new Set();
  let activeUploads = 0;
  let pending = Promise.resolve();

  const all = () => getState().evangelhoClips || [];
  const visible = clip => !publishing.has(clip.id);
  const locate = id => all().find(clip => clip.id === id && visible(clip));

  function ownerCard(user) {
    const info = profile(user);
    return {id:user.id, name:info.name, publicId:info.publicId || '', avatarUrl:info.avatarUrl || null};
  }

  function card(clip) {
    const author = findUser(clip.ownerId);
    return {
      id:clip.id, title:clip.title, caption:clip.caption,
      owner:author ? ownerCard(author) : clip.owner,
      createdAt:clip.createdAt, mediaUrl:`${ROUTE}/${clip.id}/media`, duration:clip.duration,
    };
  }

  function list() {
    return all().filter(visible)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(card);
  }

  function mutate(operation) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }

  async function publish(req, res, user) {
    if (!uploadEnabled) throw new ClipError(503, 'A publicação de vídeos está indisponível neste servidor.');
    const rawTitle = clipText(req.headers['x-clip-title'], 'O título', 120);
    const caption = clipText(req.headers['x-clip-caption'], 'A legenda', 500);
    const title = rawTitle || 'Vídeo de ' + user.name;
    if (Number(req.headers['content-length']) > MAX_BYTES) {
      throw new ClipError(413, 'O vídeo deve ter até 100 MB.');
    }
    if (activeUploads >= MAX_UPLOADS) {
      throw new ClipError(429, 'Há outros vídeos em processamento. Tente enviar novamente em breve.');
    }

    const canceled = new AbortController();
    const abort = () => canceled.abort();
    res.once('close', abort);
    activeUploads++;
    let directory;
    try {
      directory = await mkdtemp(join(tmpdir(), 'vozchat-clip-'));
      const source = join(directory, 'upload');
      const output = join(directory, 'video.mp4');
      await receive(req, source, canceled.signal);
      const {duration, size} = await normalize({ffmpeg, ffprobe}, source, output, canceled.signal);
      const id = randomUUID();
      const key = `clips/${id}.mp4`;
      const clip = {
        id, key, title, caption, duration, size,
        ownerId:user.id, owner:ownerCard(user), createdAt:new Date().toISOString(),
      };

      try {
        canceled.signal.throwIfAborted();
        await storage.put(key, output, {
          size, contentType:MP4, signal:AbortSignal.any([canceled.signal, AbortSignal.timeout(120_000)]),
        });
        await mutate(async () => {
          canceled.signal.throwIfAborted();
          const state = getState();
          const previous = state.evangelhoClips;
          publishing.add(id);
          state.evangelhoClips = [...all(), clip];
          try {
            await save();
          } catch (err) {
            if (previous) state.evangelhoClips = previous;
            else delete state.evangelhoClips;
            throw err;
          } finally {
            publishing.delete(id);
          }
        });
      } catch (err) {
        await storage.remove(key).catch(() => {});
        if (canceled.signal.aborted) throw err;
        throw new ClipError(503, 'Não foi possível salvar o vídeo. Tente novamente em breve.');
      }

      return card(clip);
    } finally {
      res.removeListener('close', abort);
      activeUploads--;
      if (directory) await rm(directory, {recursive:true, force:true}).catch(() => {});
    }
  }

  async function remove(id, user) {
    await mutate(async () => {
      const state = getState();
      const clip = locate(id);
      const previousDeletes = state.evangelhoClipDeletes || [];
      const queued = previousDeletes.find(entry => entry.id === id);
      const target = clip || queued;
      if (!target) throw new ClipError(404, 'Vídeo não encontrado.');
      if (target.ownerId !== user.id) throw new ClipError(403, 'Apenas o autor deste perfil pode apagar o vídeo.');
      if (!storage) throw new ClipError(503, 'O armazenamento de vídeos está indisponível.');

      if (clip) {
        const previousClips = all();
        state.evangelhoClips = previousClips.filter(entry => entry.id !== id);
        state.evangelhoClipDeletes = [...previousDeletes, {id, key:clip.key, ownerId:clip.ownerId}];
        try {
          await save();
        } catch {
          state.evangelhoClips = previousClips;
          state.evangelhoClipDeletes = previousDeletes;
          throw new ClipError(503, 'Não foi possível atualizar a lista de vídeos. Tente novamente.');
        }
      }

      try {
        await storage.remove(target.key);
      } catch {
        throw new ClipError(503, 'O vídeo saiu da lista. Tente apagar novamente para remover o arquivo.');
      }

      const deletions = state.evangelhoClipDeletes;
      state.evangelhoClipDeletes = deletions.filter(entry => entry.id !== id);
      try {
        await save();
      } catch {
        // The clip and its file are gone. Keep the idempotent cleanup record for another attempt.
        state.evangelhoClipDeletes = deletions;
      }
    });
  }

  async function serveMedia(req, res, clip) {
    if (!storage) throw new ClipError(503, 'O armazenamento de vídeos está indisponível.');
    const headers = {
      'Content-Type':MP4, 'Accept-Ranges':'bytes',
      'Cache-Control':'private, no-store',
    };
    const range = req.headers.range ? byteRange(req.headers.range, clip.size) : undefined;
    if (range === null) {
      res.writeHead(416, {...headers, 'Content-Range':`bytes */${clip.size}`});
      res.end();
      return;
    }
    if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${clip.size}`;
    headers['Content-Length'] = range ? range.end - range.start + 1 : clip.size;
    const status = range ? 206 : 200;
    if (req.method === 'HEAD') {
      res.writeHead(status, headers);
      res.end();
      return;
    }

    const canceled = new AbortController();
    const abort = () => canceled.abort();
    res.once('close', abort);
    try {
      let stream;
      try {
        stream = await storage.open(clip.key, {...range, signal:canceled.signal});
      } catch (err) {
        if (err.code === 'ENOENT') throw new ClipError(404, 'Arquivo de vídeo indisponível.');
        throw new ClipError(503, 'Não foi possível carregar o vídeo. Tente novamente em breve.');
      }
      res.writeHead(status, headers);
      await pipeline(stream, res, {signal:canceled.signal});
    } finally {
      res.removeListener('close', abort);
    }
  }

  async function handle({req, res, url, user, json, error}) {
    const pathname = url.pathname;
    if (pathname !== ROUTE && !pathname.startsWith(ROUTE + '/')) return false;
    if (!user) {
      error(res, 401, 'Entre na sua conta para acessar os vídeos.');
      return true;
    }

    try {
      const item = /^\/api\/evangelho\/clips\/([0-9a-f-]{36})(\/media)?$/.exec(pathname);
      if (pathname === ROUTE && req.method === 'GET') {
        json(res, 200, {clips:list(), uploadEnabled, maxBytes:MAX_BYTES});
      } else if (pathname === ROUTE && req.method === 'POST') {
        const clip = await publish(req, res, user);
        if (!res.destroyed) json(res, 201, {clip});
      } else if (item && !item[2] && req.method === 'DELETE') {
        await remove(item[1], user);
        res.writeHead(204, {'Cache-Control':'no-store'});
        res.end();
      } else if (item?.[2] && ['GET', 'HEAD'].includes(req.method)) {
        const clip = locate(item[1]);
        if (!clip) throw new ClipError(404, 'Vídeo não encontrado.');
        await serveMedia(req, res, clip);
      } else {
        throw new ClipError(404, 'Rota de vídeos não encontrada.');
      }
    } catch (err) {
      if (res.destroyed) return true;
      if (res.headersSent) {
        res.destroy();
      } else {
        if (!req.complete && req.method === 'POST') res.setHeader('Connection', 'close');
        if (err instanceof ClipError) error(res, err.status, err.message);
        else error(res, 503, 'Não foi possível concluir esta operação com o vídeo. Tente novamente.');
      }
    }
    return true;
  }

  return {handle, list};
}

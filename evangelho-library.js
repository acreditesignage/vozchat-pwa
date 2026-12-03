import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

const assets = new URL('./evangelho-assets/', import.meta.url);
const bible = {
  name: 'Bíblia Livre',
  credit: '© 2018 Diego Santos, Mario Sérgio e Marco Teles',
  source: 'https://ebible.org/find/details.php?id=porbr2018',
  license: 'https://creativecommons.org/licenses/by/3.0/br/'
};

const books = Object.fromEntries(`GEN Gênesis|EXO Êxodo|LEV Levítico|NUM Números|DEU Deuteronômio|JOS Josué|JDG Juízes|RUT Rute|1SA 1 Samuel|2SA 2 Samuel|1KI 1 Reis|2KI 2 Reis|1CH 1 Crônicas|2CH 2 Crônicas|EZR Esdras|NEH Neemias|EST Ester|JOB Jó|PSA Salmos|PRO Provérbios|ECC Eclesiastes|SOL Cânticos|ISA Isaías|JER Jeremias|LAM Lamentações|EZE Ezequiel|DAN Daniel|HOS Oseias|JOE Joel|AMO Amós|OBA Obadias|JON Jonas|MIC Miqueias|NAH Naum|HAB Habacuque|ZEP Sofonias|HAG Ageu|ZEC Zacarias|MAL Malaquias|MAT Mateus|MAR Marcos|LUK Lucas|JOH João|ACT Atos|ROM Romanos|1CO 1 Coríntios|2CO 2 Coríntios|GAL Gálatas|EPH Efésios|PHI Filipenses|COL Colossenses|1TH 1 Tessalonicenses|2TH 2 Tessalonicenses|1TI 1 Timóteo|2TI 2 Timóteo|TIT Tito|PHM Filemom|HEB Hebreus|JAM Tiago|1PE 1 Pedro|2PE 2 Pedro|1JO 1 João|2JO 2 João|3JO 3 João|JUD Judas|REV Apocalipse`.split('|').map(entry => [entry.slice(0, 3), entry.slice(4)]));

function normalize(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

function bookKey(value) {
  return normalize(value).replace(/^iii\b/, '3').replace(/^ii\b/, '2').replace(/^i\b/, '1')
    .replace(/[^a-z0-9]/g, '');
}

const aliases = new Map();
for (const [code, name] of Object.entries(books)) {
  for (const term of [code, name, name.slice(0, name.startsWith('1 ') || name.startsWith('2 ') || name.startsWith('3 ') ? 5 : 3)]) {
    aliases.set(bookKey(term), code);
  }
}
for (const [name, code] of Object.entries({ gn:'GEN', ex:'EXO', sl:'PSA', salmo:'PSA', pv:'PRO', ct:'SOL', cantares:'SOL', mat:'MAT', mt:'MAT', mc:'MAR', lc:'LUK', jo:'JOH', jn:'JON', at:'ACT', rm:'ROM', gl:'GAL', ef:'EPH', hb:'HEB', tg:'JAM', ap:'REV' })) {
  aliases.set(name, code);
}

const verses = new Map();
for (const line of gunzipSync(readFileSync(new URL('biblia-livre.vpl.gz', assets))).toString('utf8').split('\n')) {
  const match = /^([A-Z0-9]{3}) (\d+):(\d+) (.+)$/.exec(line.trimEnd());
  if (!match || !books[match[1]]) continue;
  const [, code, chapter, verse, text] = match;
  const key = `${code}:${chapter}`;
  if (!verses.has(key)) verses.set(key, new Map());
  verses.get(key).set(Number(verse), text);
}

function passage(code, chapter, start, end = start) {
  const chapterVerses = verses.get(`${code}:${chapter}`);
  if (!chapterVerses || end < start || end - start > 11) return null;
  const text = [];
  for (let verse = start; verse <= end; verse++) {
    if (!chapterVerses.has(verse)) return null;
    text.push(chapterVerses.get(verse));
  }
  return {
    reference: `${books[code]} ${chapter}:${start}${end === start ? '' : `–${end}`}`,
    text: text.join(' '),
    translation: bible.name,
    attribution: bible
  };
}

function parseReference(reference) {
  if (typeof reference !== 'string' || reference.length > 100) return null;
  const match = /^(.+?)\s*(\d{1,3})(?:\s*[:.,]\s*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?)?$/.exec(reference.trim());
  if (!match) return null;
  const [, name, chapter, start, end] = match;
  const code = Object.entries(books).find(([, fullName]) => fullName.toLocaleLowerCase('pt-BR') === name.trim().toLocaleLowerCase('pt-BR'))?.[0]
    || aliases.get(bookKey(name));
  return code ? { code, chapter: Number(chapter), start: Number(start || 0), end: Number(end || start || 0) } : null;
}

export function resolvePassage(reference) {
  const match = parseReference(reference);
  return match?.start ? passage(match.code, match.chapter, match.start, match.end) : null;
}

export function searchBible(query) {
  const found = parseReference(query);
  if (found?.start) {
    const result = passage(found.code, found.chapter, found.start, found.end);
    return result ? [result] : [];
  }
  if (found) {
    const chapterVerses = verses.get(`${found.code}:${found.chapter}`);
    return chapterVerses ? [...chapterVerses.keys()].map(verse => passage(found.code, found.chapter, verse)) : [];
  }
  const key = bookKey(query);
  return Object.entries(books).filter(([code, name]) => aliases.get(key) === code || bookKey(name).startsWith(key))
    .slice(0, 16).map(([code]) => passage(code, 1, 1)).filter(Boolean);
}

const catalog = [
  { id:'amanhecer', title:'Amanhecer', artist:'VozChat', kind:'Instrumental' },
  { id:'aguas-calmas', title:'Águas calmas', artist:'VozChat', kind:'Ambiente' },
  { id:'caminho', title:'Caminho', artist:'VozChat', kind:'Instrumental' }
].map(track => ({ ...track, url:`/api/evangelho/music/${track.id}/audio` }));

export async function handleLibrary({ req, res, url, json, error, serveBlob }) {
  const route = url.pathname;
  if (req.method === 'GET' && route === '/api/evangelho/bible') {
    const query = (url.searchParams.get('q') || '').slice(0, 100);
    json(res, 200, { passages: searchBible(query), attribution: bible });
    return true;
  }
  if (req.method === 'GET' && route === '/api/evangelho/music') {
    const query = normalize((url.searchParams.get('q') || '').slice(0, 100));
    json(res, 200, { tracks: catalog.filter(track => normalize(`${track.title} ${track.artist} ${track.kind}`).includes(query)) });
    return true;
  }
  const audio = /^\/api\/evangelho\/music\/([a-z-]+)\/audio$/.exec(route);
  if (audio && req.method === 'GET') {
    const track = catalog.find(item => item.id === audio[1]);
    if (!track) error(res, 404, 'Faixa não encontrada.');
    else serveBlob(req, res, await readFile(new URL(`${track.id}.mp3`, assets)), {
      'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, max-age=3600', 'Accept-Ranges': 'bytes'
    });
    return true;
  }
  return false;
}

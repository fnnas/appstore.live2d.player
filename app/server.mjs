import http from 'node:http';
import { discoverLocal } from './formats/standalone/local.mjs';
import { standaloneModel } from './formats/standalone/remote.mjs';
import { urlHistory } from './url-history.mjs';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, lstat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { constants as zlib, createGzip } from 'node:zlib';
import {
  fileRevision, fnosApi, gatewayUid, grantedFolders, linuxFiles, nasPath, permission, PlayerError, prefix,
  readablePaths, requireAcl, requireWritableFolder
} from './access.mjs';
import { caseMatcher } from './formats/manifest/case.mjs';
import { companionManifests, manifestLimit, parseModel as parseManifest } from './model.mjs';
import { projectRequests } from './formats/project/request.mjs';
import { createRemoteReader, remoteName, remoteUrl, resolveRemote } from './remote.mjs';
import { createRemoteCache } from './remote-cache.mjs';

const publicDir = fileURLToPath(new URL('./public/', import.meta.url));
const duration = 30 * 60 * 1000;
const maxModelBytes = 512 * 1024 * 1024;
const manifestKey = 'manifest';
const parseModel = (data, file, options) => parseManifest(data, file, { ...options, compatible: true });
const describe = ({ id, type, name, required, reference }) => ({ id, type, name, required, reference });
const digest = data => createHash('sha256').update(data).digest('hex');
const privateCache = 'private, no-cache';
const staticFiles = new Map([
  ['/', 'index.html'], ['/open', 'index.html'], ['/open/', 'index.html'],
  ['/style.css', 'style.css'], ['/player.js', 'player.js'], ['/callback.js', 'callback.js'],
  ['/callback.html', 'callback.html'], ['/icon.png', 'icon.png'],
  ['/vendor/live2d.min.js', 'vendor/live2d.min.js'],
  ['/vendor/live2dcubismcore.min.js', 'vendor/live2dcubismcore.min.js'],
  ['/vendor/live2dcubismmotionsynccore.min.js', 'vendor/live2dcubismmotionsynccore.min.js']
]);
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png'
};
const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' blob:; media-src 'self' blob:; " +
  "object-src 'none'; base-uri 'none'; form-action 'none'";

function json(res, status, result) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(result));
}

function acceptsGzip(header = '') {
  const weights = new Map();
  for (const entry of header.toLowerCase().split(',')) {
    const [encoding, weight] = entry.trim().split(/\s*;\s*/);
    const quality = /^q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.exec(weight);
    weights.set(encoding, weight === undefined ? 1 : Number(quality?.[1] ?? 0));
  }
  const gzip = weights.get('gzip') ?? weights.get('*') ?? 0;
  return gzip > 0 && gzip >= (weights.get('identity') ?? 0);
}

function revalidate(req, res, headers, hash) {
  if (hash === undefined) return false;
  const opaque = `"${hash}"`;
  headers['cache-control'] = privateCache;
  headers.etag = `W/${opaque}`;
  const validator = req.headers['if-none-match']?.trim();
  // Compare weakly. Quoted entity tags can contain commas.
  const tags = validator?.match(/(?:W\/)?"[\x21\x23-\x7e\x80-\xff]*"/g);
  if (validator !== '*' && !tags?.some(tag => tag.replace(/^W\//, '') === opaque)) return false;
  res.writeHead(304, headers).end();
  return true;
}

function assetHeaders(asset, size) {
  const headers = { 'content-type': asset.mime };
  const compressible = size >= 1024 && (asset.type === 'moc' || asset.mime === 'application/json');
  if (compressible) headers.vary = 'Accept-Encoding';
  return headers;
}

async function sendAsset(req, res, asset, size, openStream, hash) {
  const headers = assetHeaders(asset, size);
  if (revalidate(req, res, headers, hash)) return;
  const gzip = headers.vary && acceptsGzip(req.headers['accept-encoding']);
  if (gzip) headers['content-encoding'] = 'gzip';
  else headers['content-length'] = size;

  res.writeHead(200, headers);
  if (!size) res.end();
  else if (gzip) await pipeline(openStream(), createGzip({ level: zlib.Z_BEST_SPEED }), res);
  else await pipeline(openStream(), res);
}

async function input(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '') ||
      req.headers['sec-fetch-site'] === 'cross-site') throw new PlayerError('bad-request');
  const parts = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > 16384) throw new PlayerError('too-large', 413);
    parts.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(parts)); }
  catch { throw new PlayerError('bad-request'); }
}

export function createPlayerServer({
  api, files = linuxFiles(), remote = createRemoteReader(), root = publicDir, now = Date.now, cache
} = {}) {
  const history = urlHistory(cache?.parent);
  const sessions = new Map();
  const busy = new Map();
  const saving = new Set();
  const newCache = createRemoteCache(cache);
  const cacheSecret = randomBytes(32);
  let remoteTransfers = 0;
  const sendProject = projectRequests({ api, files, remoteTransfer, fetchRemote });

  function dropSession(id) {
    const session = sessions.get(id);
    sessions.delete(id);
    session.dropped = true;
    if (!session.active) void session.network?.cache.close();
  }

  function expireSessions() {
    for (const [id, entry] of sessions) {
      if (entry.until <= now()) dropSession(id);
    }
  }

  async function useSession(session, operation) {
    session.active++;
    try { return await operation(); }
    finally {
      if (--session.active === 0 && session.dropped) await session.network?.cache.close();
    }
  }

  function openSession(uid, file, resources, inventory, network = null, declared = resources) {
    expireSessions();
    const own = [];
    for (const [id, entry] of sessions) {
      if (entry.uid === uid) own.push(id);
    }
    if (own.length >= 16) dropSession(own[0]);
    if (sessions.size >= 256) dropSession(sessions.keys().next().value);
    const id = randomUUID();
    const byCacheKey = new Map();
    for (const entry of inventory) {
      const asset = resources.get(entry.id);
      if (!asset) continue;
      // The key partitions the browser cache. The current lease still authorizes each request.
      const identity = JSON.stringify([uid, network ? 'remote' : 'local', network?.privateOrigin, asset.type, asset.file]);
      entry.cacheKey = createHmac('sha256', cacheSecret).update(identity).digest('hex');
      byCacheKey.set(entry.cacheKey, asset);
    }
    sessions.set(id, { uid, file, resources, declared, byCacheKey, network, until: now() + duration, active: 0 });
    return id;
  }

  function ownSession(id, uid) {
    const session = sessions.get(id);
    if (!session || session.uid !== uid) throw new PlayerError('not-found', 404);
    if (session.until <= now()) {
      dropSession(id);
      throw new PlayerError('expired', 410);
    }
    return session;
  }

  async function checkLocalAsset(uid, session, asset) {
    const check = await permission(api, uid, session.file, asset.file);
    const allowed = await check([session.file, asset.file]);
    if (!allowed.has(session.file) || !allowed.has(asset.file)) throw new PlayerError('user-denied', 403);
  }

  async function remoteTransfer(response, operation) {
    if (remoteTransfers >= 4) throw new PlayerError('busy', 429);
    const abort = new AbortController();
    const cancel = () => abort.abort();
    if (response.destroyed) cancel();
    response.once('close', cancel);
    remoteTransfers++;
    try {
      abort.signal.throwIfAborted();
      return await operation(abort.signal);
    } finally {
      remoteTransfers--;
      response.off('close', cancel);
    }
  }

  async function fetchRemote(url, limit, privateOrigin, signal, head = false) {
    const result = await remote(url, limit, { clientSignal: signal, privateOrigin, head });
    signal.throwIfAborted();
    return result;
  }

  async function loadCompanion(names, load, matches) {
    let failure;
    for (const name of names) {
      try {
        const candidate = await load(name);
        if (matches(candidate.parsed.assets[candidate.parsed.model.moc].file)) return candidate;
        failure ??= new PlayerError('not-model', 400, name);
      } catch (error) {
        if (!['missing-file', 'remote-missing', 'invalid-json', 'not-model', 'user-denied', 'app-denied'].includes(error.code)) {
          throw error;
        }
        failure ??= new PlayerError(error.code, error.status, name);
      }
    }
    throw failure;
  }

  function matchesRemoteGeometry(reference, selected) {
    if (reference === selected.href) return true;
    if (!selected.search) return false;
    const companion = new URL(reference);
    if (companion.search) return false;
    const unversioned = new URL(selected.href);
    unversioned.search = '';
    return companion.href === unversioned.href;
  }

  async function previewRemote(uid, request, response, body) {
    const url = remoteUrl(body?.url);
    const privateOrigin = body?.allowPrivate === true ? url.origin : undefined;
    if (privateOrigin && request.headers['x-trim-isadmin'] !== 'true') {
      throw new PlayerError('remote-admin', 403);
    }
    const companions = companionManifests(remoteName(url));
    const { result, parsed: { assets, model } } = await remoteTransfer(response, async signal => {
      let foundManifest = false;
      const load = async target => {
        const result = await fetchRemote(target, manifestLimit, privateOrigin, signal);
        foundManifest = true;
        const parsed = parseModel(result.data, result.url, { resolve: resolveRemote, filename: remoteName(result.url) });
        return { result, parsed };
      };
      if (!companions.length) return load(url.href);
      try {
        return await loadCompanion(companions,
          name => load(new URL(encodeURIComponent(name), url).href),
          file => matchesRemoteGeometry(file, url));
      } catch (error) {
        if (foundManifest || error.code !== 'remote-missing' || !/\.moc3?(?:\.bytes)?$/i.test(url.pathname)) throw error;
        const inferred = await standaloneModel(url, target => fetchRemote(target, manifestLimit, privateOrigin, signal, true));
        if (!inferred) throw error;
        return inferred;
      }
    });
    const geometryUrl = companions.length && assets[model.moc].file !== url.href ? url.href : undefined;
    if (geometryUrl) assets[model.moc].file = geometryUrl;
    const resources = new Map(assets.map(asset => [asset.id, asset]));
    const network = { originalUrl: url.href, privateOrigin, manifestUrl: result.url, manifestHash: digest(result.data), geometryUrl,
      sizes: new Map(), bytes: 0, cache: newCache(), pending: new Map() };
    await network.cache.remember(manifestKey, result.data);
    if (response.destroyed) {
      await network.cache.close();
      throw new PlayerError('remote-fetch', 502);
    }
    const inventory = assets.map(describe);
    return { id: openSession(uid, null, resources, inventory, network), model, warnings: [], assets: inventory };
  }

  async function readRemoteAsset(network, asset, signal, head = false) {
    try { return await fetchRemote(asset.file, asset.maximum, network.privateOrigin, signal, head); }
    catch (error) {
      if (error.code !== 'remote-missing' || !asset.fallback) throw error;
      return fetchRemote(asset.fallback.file, asset.maximum, network.privateOrigin, signal, head);
    }
  }

  // Both playback and saving use the original bytes for each resource in this session.
  async function remoteBytes(res, network, asset, consume) {
    return remoteTransfer(res, async signal => {
      for (;;) {
        const cached = await network.cache.read(asset.id);
        signal.throwIfAborted();
        if (cached) return consume(cached, network.cache.metadata(asset.id)?.hash);
        const pending = network.pending.get(asset.id);
        if (!pending) break;
        // A cancelled owner must not cancel other requests for this resource.
        const shared = await pending.catch(() => undefined);
        signal.throwIfAborted();
        if (shared) return consume(shared.data, shared.hash);
      }
      const pending = readRemoteAsset(network, asset, signal).then(async ({ data }) => {
        const total = network.bytes - (network.sizes.get(asset.id) ?? 0) + data.length;
        if (total > maxModelBytes) throw new PlayerError('too-large', 413);
        network.sizes.set(asset.id, data.length);
        network.bytes = total;
        const hash = digest(data);
        await network.cache.remember(asset.id, data, hash);
        return { data, hash };
      });
      network.pending.set(asset.id, pending);
      let result;
      try { result = await pending; }
      finally { network.pending.delete(asset.id); }
      signal.throwIfAborted();
      return consume(result.data, result.hash);
    });
  }

  async function saveRemote(uid, req, res, session, folder) {
    const { manifestUrl, manifestHash, privateOrigin } = session.network;
    if (privateOrigin && req.headers['x-trim-isadmin'] !== 'true') throw new PlayerError('remote-admin', 403);
    if (saving.has(uid) || saving.size >= 4) throw new PlayerError('busy', 429);
    saving.add(uid);
    try {
      await requireWritableFolder(api, uid, folder);
      const data = await remoteTransfer(res, async signal => {
        const cached = await session.network.cache.read(manifestKey);
        return cached ?? (await fetchRemote(manifestUrl, manifestLimit, privateOrigin, signal)).data;
      });
      if (digest(data) !== manifestHash) throw new PlayerError('file-changed', 409);
      const { copy, model } = parseModel(data, manifestUrl, {
        resolve: resolveRemote, filename: remoteName(manifestUrl), copy: true
      });
      if (session.network.geometryUrl) copy.assets[model.moc].file = session.network.geometryUrl;
      const manifest = Buffer.from(JSON.stringify(copy.manifest));
      if (manifest.length > manifestLimit) throw new PlayerError('too-large', 413);
      let bytes = 0;
      const progress = session.saveProgress = { done: 0, total: copy.assets.length + 1, bytes: 0 };
      const savedPath = await files.saveModel(folder, copy.name, async write => {
        for (const asset of copy.assets) {
          try {
            await remoteBytes(res, session.network, asset, async data => {
              bytes += data.length;
              if (bytes > maxModelBytes) throw new PlayerError('too-large', 413);
              await write(asset.output, data);
              progress.done++;
              progress.bytes = bytes;
            });
          } catch (error) {
            if (error instanceof PlayerError) throw new PlayerError(error.code, error.status, asset.name);
            throw error;
          }
        }
        if (res.destroyed) throw new PlayerError('save-failed');
        await write(null, manifest);
        progress.done++;
        progress.bytes += manifest.length;
      }, copy.legacy);
      return { path: savedPath };
    } catch (error) {
      if (['EACCES', 'EPERM', 'EROFS'].includes(error?.code) ||
          error instanceof PlayerError && error.code === 'app-denied') {
        throw new PlayerError('save-denied', 403);
      }
      if (['ENOSPC', 'EDQUOT'].includes(error?.code)) throw new PlayerError('save-failed', 507);
      throw error;
    } finally {
      delete session.saveProgress;
      saving.delete(uid);
    }
  }

  async function remoteAsset(req, res, session, asset) {
    if (session.network.privateOrigin && req.headers['x-trim-isadmin'] !== 'true') {
      throw new PlayerError('remote-admin', 403);
    }
    try {
      const entry = session.network.cache.metadata(asset.id);
      if (entry && revalidate(req, res, assetHeaders(asset, entry.size), entry.hash)) return;
      await remoteBytes(res, session.network, asset, async (data, hash) => {
        res.setTimeout(18000, () => res.destroy());
        // A slow client still holds the downloaded buffer in memory.
        await sendAsset(req, res, asset, data.length, () => Readable.from([data]), hash);
      });
    } catch (error) {
      if (error instanceof PlayerError) throw new PlayerError(error.code, error.status, asset.name);
      throw error;
    }
  }

  async function listModels(uid, folder) {
    const check = await permission(api, uid, folder);
    await requireAcl(check, folder);
    const entries = (await files.list(folder)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const models = [];
    const folders = [];
    for (let offset = 0; offset < entries.length; offset += 32) {
      const candidates = entries.slice(offset, offset + 32).map(entry => ({ ...entry, path: path.posix.join(folder, entry.name) }));
      const allowed = await check(candidates.map(entry => entry.path));
      for (const entry of candidates) {
        if (allowed.has(entry.path)) (entry.directory ? folders : models).push({ name: entry.name, path: entry.path });
      }
    }
    return { models, folders };
  }

  async function preview(uid, file) {
    const companions = companionManifests(path.posix.basename(file));
    if (!companions.length && !/\.json$/i.test(file)) throw new PlayerError('not-model');
    const check = await permission(api, uid, file);
    await requireAcl(check, file);
    let parsed;
    if (companions.length) {
      const source = file;
      try {
        const candidate = await loadCompanion(companions, async name => {
          const manifest = path.posix.join(path.posix.dirname(source), name);
          await requireAcl(check, manifest);
          return { manifest, parsed: parseModel(await files.read(manifest, manifestLimit), manifest) };
        }, asset => asset === source);
        file = candidate.manifest;
        parsed = candidate.parsed;
      } catch (error) {
        if (!files.list || !['missing-file', 'user-denied'].includes(error.code)) throw error;
        parsed = await discoverLocal(source, files, check);
        if (!parsed) throw error;
      }
    } else parsed = parseModel(await files.read(file, manifestLimit), file);
    const { assets, model } = parsed;
    const matchCase = caseMatcher(path.posix.dirname(file), files, check);
    const resources = new Map();
    const warnings = [];
    const inventory = [];
    let total = 0;
    for (let offset = 0; offset < assets.length; offset += 16) {
      const group = assets.slice(offset, offset + 16);
      const allowed = await check(group.flatMap(asset => asset.fallback ? [asset.file, asset.fallback.file] : [asset.file]));
      const results = await Promise.all(group.map(async asset => {
        if (!allowed.has(asset.file)) return new PlayerError('user-denied', 403);
        try {
          try { return await files.probe(asset.file, asset.maximum); }
          catch (error) {
            if (error.code !== 'missing-file') throw error;
            const matched = await matchCase(asset.file);
            if (matched) {
              const size = await files.probe(matched, asset.maximum);
              Object.assign(asset, { file: matched, name: path.posix.basename(matched),
                reference: path.posix.relative(path.posix.dirname(file), matched) });
              return size;
            }
            if (!asset.fallback || !allowed.has(asset.fallback.file)) throw error;
            const size = await files.probe(asset.fallback.file, asset.maximum);
            Object.assign(asset, asset.fallback, { reference: path.posix.relative(path.posix.dirname(file), asset.fallback.file) });
            return size;
          }
        }
        catch (error) {
          if (!(error instanceof PlayerError)) throw error;
          return error;
        }
      }));
      for (const [index, asset] of group.entries()) {
        const result = results[index];
        if (result instanceof PlayerError) {
          if (asset.required && !(asset.type === 'texture' && result.code === 'missing-file')) {
            throw new PlayerError(result.code, result.status, asset.name);
          }
          warnings.push({ name: asset.name, code: result.code });
          inventory.push({ ...describe(asset), error: result.code });
        } else {
          total += result;
          if (total > maxModelBytes) throw new PlayerError('too-large', 413);
          resources.set(asset.id, asset);
          inventory.push({ ...describe(asset), bytes: result });
        }
      }
    }
    const exists = id => resources.has(id);
    if (!model.textures.some(exists)) throw new PlayerError('missing-file', 404, assets[model.textures[0]].name);
    if (model.motions.some(group => !group.entries.length || group.entries.some(entry => !exists(entry.asset)))) {
      // Comparison describes the export even when the live controls omit unavailable files.
      model.declaredMotionGroups = model.motions.map(({ name, entries }) => ({
        name, files: entries.map(entry => entry.asset)
      }));
    }
    const unavailableMotionGroups = model.motions.flatMap(group =>
      !group.entries.some(entry => exists(entry.asset)) ? [{
        name: group.name, errors: [...new Set(group.entries.map(entry => inventory[entry.asset].error))]
      }] : []);
    if (unavailableMotionGroups.length) model.unavailableMotionGroups = unavailableMotionGroups;
    model.motions = model.motions.map(group => ({
      ...group, entries: group.entries.filter(entry => exists(entry.asset))
        .map(entry => entry.sound !== null && !exists(entry.sound)
          ? { ...entry, sound: null, soundError: inventory[entry.sound].error } : entry)
    })).filter(group => group.entries.length);
    model.expressions = model.expressions.filter(entry => exists(entry.asset));
    if (!exists(model.physics)) model.physics = null;
    if (!exists(model.pose)) model.pose = null;
    if (!exists(model.displayInfo)) model.displayInfo = null;
    if (!exists(model.motionSync)) model.motionSync = null;
    if (!exists(model.userData)) model.userData = null;
    return { id: openSession(uid, file, resources, inventory, null, new Map(assets.map(asset => [asset.id, asset]))),
      model, warnings, assets: inventory };
  }

  const server = http.createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('content-security-policy', policy);
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) throw new PlayerError('not-found', 404);
      const route = url.pathname.slice(prefix.length) || '/';
      if (req.method === 'GET' && route === '/health') {
        res.writeHead(204).end();
        return;
      }
      const uid = gatewayUid(req);
      const staticFile = staticFiles.get(route) ??
        (/^\/(?:vendor\/shaders\/[a-z]+\.(?:vert|frag)|chunks\/[a-zA-Z0-9-]+\.js)$/.test(route) ? route.slice(1) : null);
      if (req.method === 'GET' && staticFile) {
        const file = path.join(root, staticFile);
        const stat = await lstat(file, { bigint: true });
        if (!stat.isFile()) throw new PlayerError('not-found', 404);
        const headers = { 'content-type': mimeTypes[path.extname(file)] || 'text/plain' };
        if (revalidate(req, res, headers, `${staticFile}:${fileRevision(stat)}`)) return;
        res.writeHead(200, { ...headers, 'content-length': Number(stat.size) });
        await pipeline(createReadStream(file), res);
        return;
      }
      if (route === '/api/url-history' && req.method === 'GET') {
        json(res, 200, await history(uid, 'list'));
        return;
      }
      if (route === '/api/url-history' && req.method === 'POST') {
        const body = await input(req);
        if (body?.action === 'add') {
          const session = ownSession(body.session, uid);
          if (!session.network) throw new PlayerError('not-found', 404);
          json(res, 200, await history(uid, 'add', session.network.originalUrl));
        } else if (body?.action === 'remove' && typeof body.url === 'string') {
          json(res, 200, await history(uid, 'remove', body.url));
        } else if (body?.action === 'clear') json(res, 200, await history(uid, 'clear'));
        else throw new PlayerError('bad-request');
        return;
      }
      if (req.method === 'GET' && route === '/api/folders') {
        const granted = (await grantedFolders(api, uid)).slice(0, 256);
        const paths = [];
        for (let offset = 0; offset < granted.length; offset += 32) {
          const batch = granted.slice(offset, offset + 32);
          const readable = await readablePaths(api, uid, batch);
          paths.push(...batch.filter(folder => readable.has(folder)));
        }
        json(res, 200, { paths });
        return;
      }
      if (req.method === 'GET' && route === '/api/options') {
        json(res, 200, { allowPrivate: req.headers['x-trim-isadmin'] === 'true' });
        return;
      }
      if (req.method === 'POST' && ['/api/models', '/api/preview', '/api/preview-url', '/api/project'].includes(route)) {
        const body = await input(req);
        const count = busy.get(uid) ?? 0;
        if (count >= 4 || (!count && busy.size >= 32)) throw new PlayerError('busy', 429);
        busy.set(uid, count + 1);
        try {
          if (route === '/api/project') return await sendProject(uid, req, res, body);
          let result;
          if (route === '/api/preview-url') result = await previewRemote(uid, req, res, body);
          else {
            const file = nasPath(body?.path);
            result = route === '/api/preview' ? await preview(uid, file) : await listModels(uid, file);
          }
          json(res, 200, result);
        } finally {
          const remaining = busy.get(uid) - 1;
          if (remaining) busy.set(uid, remaining);
          else busy.delete(uid);
        }
        return;
      }
      const assetRoute = /^\/api\/preview\/([a-f0-9-]{36})\/asset\/(0|[1-9][0-9]{0,2})$/.exec(route);
      const cacheRoute = /^\/api\/asset\/([a-f0-9]{64})$/.exec(route);
      const leaseRoute = /^\/api\/preview\/([a-f0-9-]{36})$/.exec(route);
      const saveRoute = /^\/api\/preview\/([a-f0-9-]{36})\/save$/.exec(route);
      const checkRoute = /^\/api\/preview\/([a-f0-9-]{36})\/(audio|check)\/(0|[1-9][0-9]{0,2})$/.exec(route);
      if (req.method === 'GET' && checkRoute) {
        const session = ownSession(checkRoute[1], uid);
        const audio = checkRoute[2] === 'audio';
        const asset = (audio ? session.resources : session.declared).get(Number(checkRoute[3]));
        if (!asset || audio && (!session.network || asset.type !== 'audio')) throw new PlayerError('not-found', 404);
        if (session.network?.privateOrigin && req.headers['x-trim-isadmin'] !== 'true') {
          throw new PlayerError('remote-admin', 403);
        }
        try {
          if (session.network && (!audio || !session.network.sizes.has(asset.id))) {
            await useSession(session, () =>
              remoteTransfer(res, signal => readRemoteAsset(session.network, asset, signal, true)));
          } else if (!session.network) {
            await checkLocalAsset(uid, session, asset);
            await files.probe(asset.file, asset.maximum);
          }
        } catch (error) {
          if (!(error instanceof PlayerError) || error.code === 'busy') throw error;
          json(res, 200, { error: error.code });
          return;
        }
        res.writeHead(204).end();
        return;
      }
      const progressRoute = /^\/api\/preview\/([a-f0-9-]{36})\/save-progress$/.exec(route);
      if (req.method === 'GET' && progressRoute) {
        const session = ownSession(progressRoute[1], uid);
        if (!session.network) throw new PlayerError('not-found', 404);
        if (session.network.privateOrigin && req.headers['x-trim-isadmin'] !== 'true') throw new PlayerError('remote-admin', 403);
        json(res, 200, session.saveProgress ?? null);
        return;
      }
      if (req.method === 'POST' && saveRoute) {
        const body = await input(req);
        const session = ownSession(saveRoute[1], uid);
        if (!session.network) throw new PlayerError('not-found', 404);
        json(res, 200, await useSession(session, () => saveRemote(uid, req, res, session, nasPath(body?.path))));
        return;
      }
      if (req.method === 'DELETE' && leaseRoute) {
        if (req.headers['sec-fetch-site'] === 'cross-site') throw new PlayerError('bad-request');
        const session = sessions.get(leaseRoute[1]);
        if (session?.uid === uid) dropSession(leaseRoute[1]);
        res.writeHead(204).end();
        return;
      }
      if (req.method === 'GET' && (assetRoute || cacheRoute)) {
        const session = ownSession(cacheRoute ? req.headers['x-live2d-preview'] : assetRoute[1], uid);
        const asset = cacheRoute ? session.byCacheKey.get(cacheRoute[1]) : session.resources.get(Number(assetRoute[2]));
        if (!asset) throw new PlayerError('not-found', 404);
        if (session.network) {
          await useSession(session, () => remoteAsset(req, res, session, asset));
          return;
        }
        await checkLocalAsset(uid, session, asset);
        const { handle, size, version } = await files.stream(asset.file, asset.maximum);
        try {
          await sendAsset(req, res, asset, size, () => handle.createReadStream({
            start: 0, end: size - 1, autoClose: false
          }), version === undefined ? undefined : digest(version));
        } finally {
          await handle.close();
        }
        return;
      }
      throw new PlayerError('not-found', 404);
    } catch (error) {
      if (res.headersSent || res.destroyed) return res.destroy();
      if (error instanceof PlayerError) json(res, error.status, { error: error.code, detail: error.detail });
      else if (error?.code === 'ENOENT') json(res, 404, { error: 'not-found' });
      else {
        console.error('Live2D Player request failed', error?.code ?? error?.name);
        json(res, 500, { error: 'internal' });
      }
    }
  });
  const expiry = setInterval(expireSessions, 60_000).unref();
  server.once('close', () => {
    clearInterval(expiry);
    for (const id of sessions.keys()) dropSession(id);
  });
  return server;
}

function probeRuntime(expected) {
  const bun = process.versions.bun;
  const node = process.versions.node;
  if (expected === 'bun') {
    if (!bun || !Bun.semver.satisfies(bun, '>=1.3.9')) {
      throw Error(`Bun 1.3.9 or newer is required. Found ${bun ?? `Node.js ${node}`}.`);
    }
  } else if (bun || !['22', '24', '26'].includes(expected) || node.split('.')[0] !== expected) {
    throw Error(`Expected Node.js ${expected}. Found ${bun ? `Bun ${bun}` : `Node.js ${node}`}.`);
  }
  console.log(bun ? `Bun ${bun}` : `Node.js ${node}`);
  console.log('LIVE2D_RUNTIME_PROBE_OK');
}

async function main() {
  if (process.argv[2] === '--probe') {
    probeRuntime(process.argv[3]);
    return;
  }
  const socket = process.env.LIVE2D_SOCKET;
  const token = process.env.TRIM_API_TOKEN;
  if (!socket || !path.isAbsolute(socket) || !token) throw Error('Missing absolute system socket path or API token');
  const server = createPlayerServer({ api: fnosApi(token), cache: { parent: process.env.TRIM_PKGVAR } });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socket, resolve);
  });
  await chmod(socket, 0o660);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close();
      server.closeAllConnections();
    });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    console.error(error.message);
    process.exit(1);
  });
}

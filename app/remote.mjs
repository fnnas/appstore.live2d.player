import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { PlayerError } from './access.mjs';

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3]
]) blocked.addSubnet(address, prefix);
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]
]) blocked.addSubnet(address, prefix, 'ipv6');
const globalIPv6 = new BlockList();
globalIPv6.addSubnet('2000::', 3, 'ipv6');
const privateNetworks = new BlockList();
for (const [address, prefix] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]]) {
  privateNetworks.addSubnet(address, prefix);
}
privateNetworks.addSubnet('fc00::', 7, 'ipv6');

const redirects = new Set([301, 302, 303, 307, 308]);

export function remoteUrl(value, base) {
  if (typeof value !== 'string' || value.length > 4096 || /[\x00-\x20\x7f\\]/.test(value) ||
      (!base && !/^https?:\/\//i.test(value))) throw new PlayerError('invalid-url');
  let url;
  try { url = new URL(value, base); }
  catch { throw new PlayerError('invalid-url'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new PlayerError('invalid-url');
  url.hash = '';
  return url;
}

export function remoteName(url) {
  const name = path.posix.basename(new URL(url).pathname);
  try { return decodeURIComponent(name); } catch { return name; }
}

export function resolveRemote(base, value, extension) {
  try {
    // Live2D exports may reference filenames containing literal spaces.
    const url = remoteUrl(value.replaceAll(' ', '%20'), base);
    const name = remoteName(url);
    return extension.test(name) ? { file: url.href, name } : null;
  } catch { return null; }
}

function publicAddress(address, local) {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address) && !local.check(address);
  return family === 6 && globalIPv6.check(address, 'ipv6') &&
    !blocked.check(address, 'ipv6') && !local.check(address, 'ipv6');
}

async function resolveHost(host, resolve, signal) {
  signal.throwIfAborted();
  let cancel;
  try {
    const aborted = new Promise((_, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
    });
    return await Promise.race([aborted, resolve(host, { all: true })]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function destination(url, resolve, privateOrigin, signal) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const literal = isIP(host);
  const found = literal ? [{ address: host }] : await resolveHost(host, resolve, signal);
  const local = new BlockList();
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries) local.addAddress(entry.address, entry.family === 'IPv6' ? 'ipv6' : 'ipv4');
  }
  function allowed(address) {
    if (publicAddress(address, local)) return true;
    const family = isIP(address);
    return url.origin === privateOrigin && family !== 0 &&
      privateNetworks.check(address, family === 6 ? 'ipv6' : 'ipv4');
  }
  if (!found.length || found.some(({ address }) => !allowed(address))) {
    throw new PlayerError('remote-private', 403);
  }
  // Match curl's default family preference when a host has both A and AAAA.
  return found.find(({ address }) => isIP(address) === 4)?.address ?? found[0].address;
}

export async function curlGet(url, address, limit, signal, head = false) {
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const args = ['--disable', '--silent', '--noproxy', '*', '--globoff', '--http1.1',
    '--proto', '=http,https', '--connect-timeout', '5', '--max-time', '15',
    '--max-filesize', String(limit), '--compressed', '--include'];
  if (head) args.push('--head');
  if (!isIP(host)) args.push('--resolve', `${host}:${port}:${isIP(address) === 6 ? `[${address}]` : address}`);
  const child = spawn('curl', [...args, '--', url.href], {
    stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: process.env.PATH }, signal, windowsHide: true
  });
  const closed = new Promise(resolve => {
    child.on('error', () => {});
    child.once('close', code => resolve(code));
  });
  const chunks = [];
  let headers = Buffer.alloc(0);
  let status, location;
  let headerBytes = 0, bytes = 0;
  try {
    for await (let chunk of child.stdout) {
      if (status === undefined) {
        headers = Buffer.concat([headers, chunk]);
        while (status === undefined) {
          const end = headers.indexOf('\r\n\r\n');
          if (headerBytes + (end < 0 ? headers.length : end + 4) > 32768) {
            throw new PlayerError('remote-fetch', 502);
          }
          if (end === -1) break;
          headerBytes += end + 4;
          const [line, ...fields] = headers.subarray(0, end).toString('latin1').split('\r\n');
          const match = /^HTTP\/1\.[01] (\d{3})(?: |$)/.exec(line);
          if (!match) throw new PlayerError('remote-fetch', 502);
          const code = Number(match[1]);
          headers = headers.subarray(end + 4);
          // A response can contain one or more interim blocks before its final status.
          if (code >= 100 && code < 200 && code !== 101) continue;
          status = code;
          const redirect = fields.find(field => /^location:/i.test(field));
          location = redirect?.slice(9).trim();
        }
        if (status === undefined) continue;
        if (head || status !== 200) return { status, location };
        chunk = headers;
        headers = Buffer.alloc(0);
      }
      bytes += chunk.length;
      if (bytes > limit) throw new PlayerError('too-large', 413);
      chunks.push(chunk);
    }
    const code = await closed;
    if (code === 63) throw new PlayerError('too-large', 413);
    if (code !== 0 || status !== 200) throw new PlayerError('remote-fetch', 502);
    return { status, data: Buffer.concat(chunks, bytes) };
  } finally {
    if (child.exitCode === null && !child.signalCode) child.kill();
    await closed;
  }
}

export function createRemoteReader({ resolve = lookup, request = curlGet } = {}) {
  return async (value, maximum, { clientSignal, privateOrigin, head } = {}) => {
    const deadline = AbortSignal.timeout(18000);
    const signal = clientSignal ? AbortSignal.any([deadline, clientSignal]) : deadline;
    let url = remoteUrl(value);
    try {
      for (let hop = 0; hop < 5; hop++) {
        const address = await destination(url, resolve, privateOrigin, signal);
        signal.throwIfAborted();
        const result = await request(url, address, maximum, signal, head);
        if (result.status === 200) return { data: result.data, url: url.href };
        if (redirects.has(result.status) && result.location) {
          url = remoteUrl(result.location, url);
          continue;
        }
        if (result.status === 404 || result.status === 410) throw new PlayerError('remote-missing', 404);
        if (result.status === 401 || result.status === 403) throw new PlayerError('remote-denied', 403);
        if (head && [405, 501].includes(result.status)) throw new PlayerError('remote-probe-unsupported', 405);
        throw new PlayerError('remote-fetch', 502);
      }
      throw new PlayerError('remote-redirect', 502);
    } catch (error) {
      if (error instanceof PlayerError) throw error;
      throw new PlayerError('remote-fetch', 502);
    }
  };
}

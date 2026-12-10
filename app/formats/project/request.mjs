import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { nasPath, permission, PlayerError, requireAcl } from '../../access.mjs';
import { remoteName, remoteUrl } from '../../remote.mjs';
import { projectFormat, projectLimit } from './format.mjs';

export function projectRequests({ api, files, remoteTransfer, fetchRemote }) {
  let active = 0;
  return async (uid, req, res, body) => {
    if (active >= 3) throw new PlayerError('busy', 429);
    active++;
    try {
      let data;
      if (typeof body?.url === 'string') {
        const url = remoteUrl(body.url);
        const privateOrigin = body.allowPrivate === true ? url.origin : undefined;
        if (privateOrigin && req.headers['x-trim-isadmin'] !== 'true') throw new PlayerError('remote-admin', 403);
        if (!projectFormat(remoteName(url))) throw new PlayerError('not-model');
        ({ data } = await remoteTransfer(res, signal => fetchRemote(url.href, projectLimit, privateOrigin, signal)));
      } else {
        const file = nasPath(body?.path);
        if (!projectFormat(path.posix.basename(file))) throw new PlayerError('not-model');
        await requireAcl(await permission(api, uid, file), file);
        data = await files.read(file, projectLimit);
      }
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': data.length });
      await pipeline(Readable.from([data]), res);
    } finally { active--; }
  };
}

import path from 'node:path';

export function alternateVoice(version, manifest, motion, sound) {
  if (typeof version !== 'string' || !/^Live2DViewerEX Config\b/i.test(version) || typeof motion !== 'string') return;
  const match = /^motions\/[^/]+\/(?:idle|tap)-j(\d{1,4})\.mtn$/i.exec(motion);
  if (!match || sound !== `${motion.slice(0, -4)}.mp3`) return;

  // Some exports ship numbered voice files next to the motions' directory.
  let directory;
  try {
    const remote = /^https?:\/\//i.test(manifest);
    directory = path.posix.basename(path.posix.dirname(remote ? new URL(manifest).pathname : manifest));
    if (remote) directory = decodeURIComponent(directory);
  } catch { return; }
  if (/^[\p{L}\p{N}_-]{1,100}$/u.test(directory)) return `voice/${directory}${match[1]}.mp3`;
}

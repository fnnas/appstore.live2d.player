import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const target = fileURLToPath(new URL('../app', import.meta.url));
const script = fileURLToPath(new URL('../package/cmd/main', import.meta.url));

test('the lifecycle script reports startup errors in the system language', { skip: process.platform !== 'linux' }, async t => {
  const state = await mkdtemp(path.join(os.tmpdir(), 'live2d-lifecycle-'));
  t.after(() => rm(state, { recursive: true }));
  const logfile = path.join(state, 'error.txt');
  for (const [language, expected] of [
    ['zh_CN.UTF-8', '系统未提供文件访问令牌。'],
    ['zh-Hant-HK', '系統未提供檔案存取權杖。'],
    ['ja', 'システムよりファイル讀取り用のトークンを受け取れず候。'],
    ['fr-CA', 'Le système n’a pas fourni le jeton d’accès aux fichiers.'],
    ['nl-NL', 'The system did not provide the file access token.']
  ]) {
    const result = spawnSync('bash', [script, 'start'], {
      env: { ...process.env, TRIM_APPDEST: target, TRIM_PKGVAR: state, TRIM_API_TOKEN: '',
        TRIM_SYS_LANGUAGE: language, TRIM_TEMP_LOGFILE: logfile },
      encoding: 'utf8'
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1, language);
    assert.equal(result.stderr, `${expected}\n`, language);
    assert.equal(await readFile(logfile, 'utf8'), `${expected}\n`, language);
  }
});

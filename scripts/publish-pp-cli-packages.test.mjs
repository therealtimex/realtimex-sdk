import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publishBundle, publishPackage } from './publish-pp-cli-packages.mjs';

const RTXEXEC = { package: '@realtimex/rtxexec', version: '0.1.0', file: 'rtxexec.tgz' };

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rtxexec-publish-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = [
    RTXEXEC,
    { package: '@realtimex/pp-cli-linux-x64', version: '2.0.36', file: 'linux.tgz' },
    { package: '@realtimex/pp-cli', version: '2.0.36', file: 'main.tgz' },
    { package: '@realtimex/sdk', version: '2.0.36', file: 'sdk.tgz' },
  ].map((entry) => {
    fs.writeFileSync(path.join(root, entry.file), entry.package);
    return { ...entry, sha256: crypto.createHash('sha256').update(entry.package).digest('hex') };
  });
  fs.writeFileSync(path.join(root, 'bundle.json'), JSON.stringify({ files }));
  return root;
}

test('publishes the release files in order and skips what npm has on retry', t => {
  const root = fixture(t);
  const published = new Map();
  const calls = [];
  const publish = (entry, directory) => publishPackage(entry, directory, {
    query: (_cmd, args) => {
      const version = published.get(args[1]);
      return version ? { status: 0, stdout: JSON.stringify(version) } : { status: 1, stdout: JSON.stringify({ error: { code: 'E404' } }) };
    },
    execute: (command, args, { cwd }) => {
      assert.equal(command, 'npm');
      assert.equal(cwd, root);
      assert.deepEqual(args, ['publish', `./${entry.file}`, '--access', 'public', '--registry', 'https://registry.npmjs.org']);
      calls.push(entry.package); published.set(`${entry.package}@${entry.version}`, entry.version);
    },
  });
  publishBundle(root, publish);
  assert.deepEqual(calls, ['@realtimex/rtxexec', '@realtimex/pp-cli-linux-x64', '@realtimex/pp-cli', '@realtimex/sdk']);
  publishBundle(root, publish);
  assert.equal(calls.length, 4);
});

test('publishes nothing when a file is not the one the release lists', t => {
  const root = fixture(t);
  fs.writeFileSync(path.join(root, 'sdk.tgz'), 'changed');
  assert.throws(() => publishBundle(root, () => assert.fail('must not publish')), /sdk\.tgz does not match/);
});

test('stops before SDK publication when the publish token is rejected', t => {
  const root = fixture(t);
  const attempted = [];
  assert.throws(() => publishBundle(root, (entry, directory) => {
    attempted.push(entry.package);
    publishPackage(entry, directory, {
      query: () => ({ status: 1, stdout: JSON.stringify({ error: { code: 'E404' } }) }),
      execute: () => { throw new Error('npm publish E403'); },
    });
  }), /E403/);
  assert.deepEqual(attempted, ['@realtimex/rtxexec']);
});

for (const code of ['E401', 'E403', 'ENOTFOUND', 'E500']) {
  test(`does not publish after registry lookup fails with ${code}`, () => {
    assert.throws(() => publishPackage(RTXEXEC, '.', {
      query: () => ({ status: 1, stdout: JSON.stringify({ error: { code } }) }),
      execute: () => assert.fail('must not attempt publish'),
    }), new RegExp(code));
  });
}

test('allows a missing version of an existing package', () => {
  let published = false;
  assert.equal(publishPackage(RTXEXEC, '.', {
    query: () => ({ status: 1, stdout: JSON.stringify({ error: { code: 'ETARGET' } }) }),
    execute: () => { published = true; },
  }), 'published');
  assert.ok(published);
});

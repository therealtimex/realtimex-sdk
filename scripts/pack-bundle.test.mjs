import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bundleTag, packBundle } from './pack-bundle.mjs';

const OPENAPI = 'a'.repeat(64);
const COMMIT = 'b'.repeat(40);

test('packs every package in publication order and records what the app pins', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pack-bundle-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [dir, manifest] of [
    ['typescript', { name: '@realtimex/sdk', version: '2.0.36' }],
    ['pp-cli/main', { name: '@realtimex/pp-cli', version: '2.0.36' }],
    ['pp-cli/packages/win32-arm64', { name: '@realtimex/pp-cli-win32-arm64', version: '2.0.36', os: ['win32'], cpu: ['arm64'] }],
    ['pp-cli/packages/darwin-x64', { name: '@realtimex/pp-cli-darwin-x64', version: '2.0.36', os: ['darwin'], cpu: ['x64'] }],
    ['rtxexec', { name: '@realtimex/rtxexec', version: '0.1.0' }],
  ]) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.writeFileSync(path.join(root, dir, 'package.json'), JSON.stringify(manifest));
  }
  const outDir = path.join(root, 'out');
  const bundle = packBundle({ root, outDir, openapiSha256: OPENAPI, sdkCommit: COMMIT });
  assert.equal(bundle.tag, 'v2.0.36-aaaaaaaaaaaa-bbbbbbb');
  assert.deepEqual(bundle.files.map((file) => [file.package, file.version, file.platform]), [
    ['@realtimex/rtxexec', '0.1.0', undefined],
    ['@realtimex/pp-cli-darwin-x64', '2.0.36', 'darwin-x64'],
    ['@realtimex/pp-cli-win32-arm64', '2.0.36', 'win32-arm64'],
    ['@realtimex/pp-cli', '2.0.36', undefined],
    ['@realtimex/sdk', '2.0.36', undefined],
  ]);
  for (const file of bundle.files) {
    const bytes = fs.readFileSync(path.join(outDir, file.file));
    assert.equal(bytes.length, file.bytes);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), file.sha256);
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(outDir, 'bundle.json'), 'utf8')), bundle);
});

test('refuses a tag that would not name exactly one build', () => {
  const valid = { version: '2.0.36', openapiSha256: OPENAPI, sdkCommit: COMMIT };
  for (const change of [{ version: 'latest' }, { openapiSha256: '' }, { sdkCommit: 'abc' }]) {
    assert.throws(() => bundleTag({ ...valid, ...change }));
  }
});

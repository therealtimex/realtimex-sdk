#!/usr/bin/env node
// Packs every package of a release once: @realtimex/rtxexec, the pp-cli
// packages and @realtimex/sdk (realtimex-ai-app#3921).
//
// The tarballs and bundle.json are attached to the GitHub release. The
// RealTimeX app pins them by SHA-256 and ships them; npm gets the same files
// afterwards (publish-pp-cli-packages.mjs), so npm can never hold up an app
// release.
//
//   node scripts/pack-bundle.mjs --out <dir> --openapi-sha256 <hex> --sdk-commit <sha>

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BUNDLE_FILE = 'bundle.json';

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Package folders in publication order: what others depend on comes first. */
export function releasePackageDirs(root = REPO_ROOT) {
  const platforms = path.join(root, 'pp-cli', 'packages');
  return [
    path.join(root, 'rtxexec'),
    ...fs
      .readdirSync(platforms)
      .sort()
      .map((entry) => path.join(platforms, entry))
      .filter((dir) => fs.existsSync(path.join(dir, 'package.json'))),
    path.join(root, 'pp-cli', 'main'),
    path.join(root, 'typescript'),
  ];
}

/** The release tag. It names everything the files are built from, so a tag's files never change. */
export function bundleTag({ version, openapiSha256, sdkCommit }) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/.test(version || '')) throw new Error(`Invalid version: ${version}`);
  if (!/^[0-9a-f]{64}$/.test(openapiSha256 || '')) throw new Error('openapiSha256 must be a SHA-256 in lower-case hex.');
  if (!/^[0-9a-f]{40}$/.test(sdkCommit || '')) throw new Error('sdkCommit must be a full commit SHA.');
  return `v${version}-${openapiSha256.slice(0, 12)}-${sdkCommit.slice(0, 7)}`;
}

function npmPack(packageDir, outDir) {
  const result = spawnSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', outDir], {
    cwd: packageDir,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`npm pack failed in ${packageDir}: ${result.stderr}`);
  return path.basename(JSON.parse(result.stdout)[0].filename);
}

export function packBundle({ root = REPO_ROOT, outDir, openapiSha256, sdkCommit, pack = npmPack }) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const version = readJson(path.join(root, 'typescript', 'package.json')).version;
  const tag = bundleTag({ version, openapiSha256, sdkCommit });
  const files = releasePackageDirs(root).map((dir) => {
    const manifest = readJson(path.join(dir, 'package.json'));
    const file = pack(dir, outDir);
    const bytes = fs.readFileSync(path.join(outDir, file));
    return {
      package: manifest.name,
      version: manifest.version,
      ...(manifest.os ? { platform: `${manifest.os[0]}-${manifest.cpu[0]}` } : {}),
      file,
      bytes: bytes.length,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    };
  });
  const bundle = { tag, version, openapiSha256, sdkCommit, files };
  fs.writeFileSync(path.join(outDir, BUNDLE_FILE), `${JSON.stringify(bundle, null, 2)}\n`);
  return bundle;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flag = (name) => {
    const index = process.argv.indexOf(name);
    return index > 0 ? process.argv[index + 1] : undefined;
  };
  const out = flag('--out');
  if (!out) throw new Error('Pass --out <dir>.');
  const bundle = packBundle({
    outDir: path.resolve(out),
    openapiSha256: flag('--openapi-sha256'),
    sdkCommit: flag('--sdk-commit'),
  });
  console.log(JSON.stringify(bundle, null, 2));
}

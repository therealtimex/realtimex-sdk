#!/usr/bin/env node

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { BUNDLE_FILE } from './pack-bundle.mjs';

const REGISTRY = 'https://registry.npmjs.org';

function run(command, args, options = {}) {
  const printable = [command, ...args].join(' ');
  console.log(`$ ${printable}`);
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    shell: false,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): ${printable}`);
  }
}

function runResult(command, args, options = {}) {
  const printable = [command, ...args].join(' ');
  console.log(`$ ${printable}`);
  return spawnSync(command, args, {
    encoding: 'utf-8',
    shell: false,
    ...options,
  });
}

function npmPreflight() {
  if (!process.env.NODE_AUTH_TOKEN && !process.env.NPM_TOKEN) {
    throw new Error('NODE_AUTH_TOKEN or NPM_TOKEN is required to publish npm packages.');
  }

  run('npm', ['whoami', '--registry', REGISTRY]);
}

/** Publish one packed file of a bundle unless npm already has that version. */
export function publishPackage(entry, directory, { execute = run, query = runResult } = {}) {
  const packageSpec = `${entry.package}@${entry.version}`;
  const existing = query('npm', ['view', packageSpec, 'version', '--json', '--registry', REGISTRY], { cwd: directory });
  if (existing.error) throw existing.error;
  let response;
  try { response = JSON.parse(existing.stdout || existing.stderr || 'null'); } catch { /* Fail closed below. */ }
  if (existing.status === 0) {
    if (response !== entry.version) throw new Error(`Unexpected registry version for ${packageSpec}`);
    console.log(`[publish] ${packageSpec} already exists; skipping`);
    return 'skipped';
  }
  const code = response?.error?.code;
  if (!['E404', 'ETARGET'].includes(code)) {
    throw new Error(`Registry lookup failed for ${packageSpec} (${code || existing.status}); not attempting publication`);
  }
  execute('npm', ['publish', `./${entry.file}`, '--access', 'public', '--registry', REGISTRY], { cwd: directory });
  return 'published';
}

/**
 * Publish the files of a GitHub release to npm, exactly as the app ships them.
 * bundle.json lists them in publication order: rtxexec and the platform
 * binaries before the packages that refer to them.
 */
export function publishBundle(directory, publish = publishPackage) {
  const bundle = JSON.parse(fs.readFileSync(path.join(directory, BUNDLE_FILE), 'utf8'));
  for (const entry of bundle.files) {
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(directory, entry.file))).digest('hex');
    if (actual !== entry.sha256) throw new Error(`${entry.file} does not match ${BUNDLE_FILE}`);
  }
  for (const entry of bundle.files) publish(entry, directory);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = process.argv[2];
  if (!directory) throw new Error('Usage: publish-pp-cli-packages.mjs <bundle directory>');
  npmPreflight();
  publishBundle(path.resolve(directory));
}

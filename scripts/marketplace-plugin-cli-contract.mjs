import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Terminal Marketplace install and update (rtgit #3564).
//
// The app exposes prepare, submit and status as separate /cli routes: an
// install can outlive one HTTP request, and its request ID must be known
// before the mutation is sent. install-marketplace-plugin composes them on the
// CLI side. It prints the request ID before submitting, never invents a new
// one after an unclear answer, and with --wait polls with growing delays up to
// a time limit. Its exit code says whether the plugin was installed. The Go
// source lives in scripts/pp-cli-go/ and is copied into the generated tree.
//
// Reads go to the app every time. The generated client answers a repeated GET
// from a five-minute response cache and can fall back to local data when the
// app is unreachable; an install's state or the owned library must never come
// from either. The app also answers these routes with Cache-Control: no-store.
//
// Rollback and component retry are left to the generated client's retry: the
// app runs each of them once per Idempotency-Key, and the client sends the
// same key on every attempt. A submission is deduplicated by its request ID.
//
// A command whose route is in the prepared spec must have its generated file;
// older app specs simply lack the routes, and then nothing is added.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GO_SOURCE_DIR = path.join(HERE, 'pp-cli-go');
const READ_MARKER = '// realtimex-sdk marketplace plugin command contract';
const ROOT_REGISTRATION = '\trootCmd.AddCommand(newInstallMarketplacePluginCmd(flags))\n';

export const MARKETPLACE_HELPER_FILES = ['marketplace_install.go', 'marketplace_install_test.go'];
export const MARKETPLACE_COMPOSED_COMMANDS = [
  'prepare-marketplace-plugin-install',
  'submit-marketplace-plugin-operation',
  'get-marketplace-operation',
];
export const MARKETPLACE_LIVE_READS = [
  'list-marketplace-plugins',
  'get-marketplace-plugin',
  'get-marketplace-operation',
];

function specCommands(sourceDir) {
  const file = path.join(sourceDir, 'filtered-openapi.json');
  if (!fs.existsSync(file)) return null;
  const { paths = {} } = JSON.parse(fs.readFileSync(file, 'utf8'));
  return new Set(Object.keys(paths).map((route) => route.split('/')[1]));
}

function contractError(detail) {
  return new Error(`Marketplace plugin command contract changed: ${detail}`);
}

function patchFile(file, label, patch) {
  let source = fs.readFileSync(file, 'utf8');
  patch((pattern, value) => {
    const next = source.replace(pattern, value);
    if (next === source) throw contractError(label);
    source = next;
  });
  fs.writeFileSync(file, source);
}

// Every read goes to the app (NoCache) and never falls back to local data
// ("live", for both the single and the paginated read helper).
function patchLiveRead(file, command) {
  if (fs.readFileSync(file, 'utf8').includes(READ_MARKER)) return;
  patchFile(file, command, (edit) => {
    edit(
      /(c, err := flags\.newClient\(\)\n(\s*)if err != nil \{\n\s*return err\n\s*\}\n)/,
      (block, _match, indent) => `${block}${indent}${READ_MARKER}\n${indent}c.NoCache = true\n`
    );
    edit(
      new RegExp(`(resolve(?:Paginated)?ReadWithStrategy\\(cmd\\.Context\\(\\), c, flags, )"auto"(, "${command}")`),
      '$1"live"$2'
    );
  });
}

function registerComposedCommand(sourceDir) {
  const file = path.join(sourceDir, 'internal', 'cli', 'root.go');
  const source = fs.readFileSync(file, 'utf8');
  if (source.includes(ROOT_REGISTRATION)) return;
  patchFile(file, 'root command registration', (edit) => {
    edit(
      /(\trootCmd\.AddCommand\(newPrepareMarketplacePluginInstallPromotedCmd\(flags\)\)\n)/,
      `$1${ROOT_REGISTRATION}`
    );
  });
}

export function patchMarketplacePluginCommands(sourceDir) {
  const dir = path.join(sourceDir, 'internal', 'cli');
  const inSpec = specCommands(sourceDir);
  const commandFile = (command) => path.join(dir, `promoted_${command}.go`);
  const all = [...new Set([...MARKETPLACE_COMPOSED_COMMANDS, ...MARKETPLACE_LIVE_READS])];
  for (const command of all) {
    if (!fs.existsSync(commandFile(command)) && inSpec?.has(command)) {
      throw contractError(`${command} is in the spec but promoted_${command}.go was not generated`);
    }
  }
  // The reads go live whenever they exist, with or without the composed command.
  let patched = 0;
  for (const command of MARKETPLACE_LIVE_READS) {
    if (!fs.existsSync(commandFile(command))) continue;
    patchLiveRead(commandFile(command), command);
    patched += 1;
  }
  const composable = MARKETPLACE_COMPOSED_COMMANDS.filter((command) => fs.existsSync(commandFile(command)));
  if (composable.length === 0) return patched; // Older app specs lack the routes.
  if (composable.length !== MARKETPLACE_COMPOSED_COMMANDS.length) {
    throw contractError(`install-marketplace-plugin needs ${MARKETPLACE_COMPOSED_COMMANDS.join(', ')}`);
  }

  for (const file of MARKETPLACE_HELPER_FILES) {
    fs.copyFileSync(path.join(GO_SOURCE_DIR, file), path.join(dir, file));
  }
  registerComposedCommand(sourceDir);
  return patched + 1;
}

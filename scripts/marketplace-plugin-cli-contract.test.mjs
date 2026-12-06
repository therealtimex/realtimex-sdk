import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MARKETPLACE_COMPOSED_COMMANDS,
  MARKETPLACE_HELPER_FILES,
  MARKETPLACE_LIVE_READS,
  patchMarketplacePluginCommands,
} from './marketplace-plugin-cli-contract.mjs';
import { composedCommandTestArgs } from './build-pp-cli-packages.mjs';

// The anchors Printing Press v4.20.1 renders for these commands.
function promoted(command, readCall) {
  return `package cli

func newPromotedCmd(flags *rootFlags) *cobra.Command {
\tcmd := &cobra.Command{
\t\tRunE: func(cmd *cobra.Command, args []string) error {
\t\t\tc, err := flags.newClient()
\t\t\tif err != nil {
\t\t\t\treturn err
\t\t\t}
${readCall}
\t\t},
\t}
\treturn cmd
}
`;
}

const GENERATED = {
  'list-marketplace-plugins': promoted(
    'list-marketplace-plugins',
    '\t\t\tdata, prov, err := resolvePaginatedReadWithStrategy(cmd.Context(), c, flags, "auto", "list-marketplace-plugins", path, params, nil, flagAll, "cursor", "cursor", "limit", "", "", cmd.ErrOrStderr())'
  ),
  'get-marketplace-plugin': promoted(
    'get-marketplace-plugin',
    '\t\t\tdata, prov, err := resolveReadWithStrategy(cmd.Context(), c, flags, "auto", "get-marketplace-plugin", false, path, params, nil, cmd.ErrOrStderr())'
  ),
  'get-marketplace-operation': promoted(
    'get-marketplace-operation',
    '\t\t\tdata, prov, err := resolveReadWithStrategy(cmd.Context(), c, flags, "auto", "get-marketplace-operation", false, path, params, nil, cmd.ErrOrStderr())'
  ),
  'prepare-marketplace-plugin-install': promoted('prepare-marketplace-plugin-install', '\t\t\tdata, statusCode, err := c.PostWithParams(cmd.Context(), path, params, body)'),
  'submit-marketplace-plugin-operation': promoted('submit-marketplace-plugin-operation', '\t\t\tdata, statusCode, err := c.PostWithParams(cmd.Context(), path, params, body)'),
};

const ROOT = `package cli

func newRootCmd(flags *rootFlags) *cobra.Command {
\trootCmd.AddCommand(newListMarketplacePluginsPromotedCmd(flags))
\trootCmd.AddCommand(newPrepareMarketplacePluginInstallPromotedCmd(flags))
\trootCmd.AddCommand(newSubmitMarketplacePluginOperationPromotedCmd(flags))
\treturn rootCmd
}
`;

const SPEC_ROUTES = {
  'list-marketplace-plugins': '/list-marketplace-plugins',
  'get-marketplace-plugin': '/get-marketplace-plugin/{pluginId}',
  'get-marketplace-operation': '/get-marketplace-operation/{pluginId}/{requestId}',
  'prepare-marketplace-plugin-install': '/prepare-marketplace-plugin-install/{pluginId}',
  'submit-marketplace-plugin-operation': '/submit-marketplace-plugin-operation/{pluginId}',
};

function generatedTree(commands = Object.keys(GENERATED), specRoutes = null) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marketplace-plugin-contract-'));
  const dir = path.join(root, 'internal', 'cli');
  fs.mkdirSync(dir, { recursive: true });
  for (const command of commands) {
    fs.writeFileSync(path.join(dir, `promoted_${command}.go`), GENERATED[command]);
  }
  fs.writeFileSync(path.join(dir, 'root.go'), ROOT);
  if (specRoutes) {
    const paths = Object.fromEntries(specRoutes.map((route) => [route, { get: { operationId: route } }]));
    fs.writeFileSync(path.join(root, 'filtered-openapi.json'), JSON.stringify({ openapi: '3.0.0', paths }));
  }
  return {
    root,
    dir,
    read: (file) => fs.readFileSync(path.join(dir, file), 'utf8'),
  };
}

test('adds install-marketplace-plugin and makes the Marketplace reads live', () => {
  const tree = generatedTree(Object.keys(GENERATED), Object.values(SPEC_ROUTES));
  try {
    assert.equal(patchMarketplacePluginCommands(tree.root), MARKETPLACE_LIVE_READS.length + 1);
    for (const command of MARKETPLACE_LIVE_READS) {
      const source = tree.read(`promoted_${command}.go`);
      assert.match(source, /c\.NoCache = true/, command);
      assert.match(source, new RegExp(`ReadWithStrategy\\(cmd\\.Context\\(\\), c, flags, "live", "${command}"`), command);
      assert.ok(!source.includes('"auto"'), command);
      assert.ok(source.indexOf('c.NoCache = true') > source.indexOf('c, err := flags.newClient()'), command);
    }
    for (const file of MARKETPLACE_HELPER_FILES) {
      assert.equal(tree.read(file), fs.readFileSync(new URL(`./pp-cli-go/${file}`, import.meta.url), 'utf8'));
    }
    const root = tree.read('root.go');
    assert.match(
      root,
      /newPrepareMarketplacePluginInstallPromotedCmd\(flags\)\)\n\trootCmd\.AddCommand\(newInstallMarketplacePluginCmd\(flags\)\)\n/
    );
    // Mutations keep the generated client's behaviour.
    assert.equal(tree.read('promoted_submit-marketplace-plugin-operation.go'), GENERATED['submit-marketplace-plugin-operation']);
    assert.equal(tree.read('promoted_prepare-marketplace-plugin-install.go'), GENERATED['prepare-marketplace-plugin-install']);
  } finally {
    fs.rmSync(tree.root, { recursive: true, force: true });
  }
});

test('patching twice changes nothing more', () => {
  const tree = generatedTree();
  try {
    patchMarketplacePluginCommands(tree.root);
    const first = Object.fromEntries(fs.readdirSync(tree.dir).map((file) => [file, tree.read(file)]));
    patchMarketplacePluginCommands(tree.root);
    const second = Object.fromEntries(fs.readdirSync(tree.dir).map((file) => [file, tree.read(file)]));
    assert.deepEqual(second, first);
    assert.equal(first['root.go'].split('newInstallMarketplacePluginCmd').length, 2);
  } finally {
    fs.rmSync(tree.root, { recursive: true, force: true });
  }
});

test('adds nothing for an older app spec without the routes', () => {
  const tree = generatedTree([], []);
  try {
    assert.equal(patchMarketplacePluginCommands(tree.root), 0);
    assert.deepEqual(fs.readdirSync(tree.dir), ['root.go']);
    assert.equal(tree.read('root.go'), ROOT);
  } finally {
    fs.rmSync(tree.root, { recursive: true, force: true });
  }
});

test('makes the reads live even when the composed command cannot be added', () => {
  const reads = ['list-marketplace-plugins', 'get-marketplace-plugin'];
  const tree = generatedTree(reads);
  try {
    assert.equal(patchMarketplacePluginCommands(tree.root), reads.length);
    for (const command of reads) {
      const source = tree.read(`promoted_${command}.go`);
      assert.match(source, /c\.NoCache = true/, command);
      assert.match(source, new RegExp(`ReadWithStrategy\\(cmd\\.Context\\(\\), c, flags, "live", "${command}"`), command);
    }
    for (const file of MARKETPLACE_HELPER_FILES) assert.ok(!fs.existsSync(path.join(tree.dir, file)), file);
    assert.equal(tree.read('root.go'), ROOT);
  } finally {
    fs.rmSync(tree.root, { recursive: true, force: true });
  }
});

test('fails when a route in the spec was not generated', () => {
  const tree = generatedTree(
    Object.keys(GENERATED).filter((command) => command !== 'get-marketplace-operation'),
    Object.values(SPEC_ROUTES)
  );
  try {
    assert.throws(() => patchMarketplacePluginCommands(tree.root), /get-marketplace-operation is in the spec/);
  } finally {
    fs.rmSync(tree.root, { recursive: true, force: true });
  }
});

test('fails when a composed command is missing even without a spec', () => {
  const tree = generatedTree(['prepare-marketplace-plugin-install', 'get-marketplace-operation']);
  try {
    assert.throws(() => patchMarketplacePluginCommands(tree.root), /install-marketplace-plugin needs/);
  } finally {
    fs.rmSync(tree.root, { recursive: true, force: true });
  }
});

test('fails when Printing Press output no longer matches an anchor', () => {
  const tree = generatedTree();
  try {
    fs.writeFileSync(
      path.join(tree.dir, 'promoted_get-marketplace-operation.go'),
      GENERATED['get-marketplace-operation'].replace('"auto"', '"local"')
    );
    assert.throws(() => patchMarketplacePluginCommands(tree.root), /contract changed: get-marketplace-operation/);
  } finally {
    fs.rmSync(tree.root, { recursive: true, force: true });
  }

  const unregistered = generatedTree();
  try {
    fs.writeFileSync(path.join(unregistered.dir, 'root.go'), 'package cli\n');
    assert.throws(() => patchMarketplacePluginCommands(unregistered.root), /root command registration/);
  } finally {
    fs.rmSync(unregistered.root, { recursive: true, force: true });
  }
});

test('the composed commands are the three the command calls', () => {
  assert.deepEqual(MARKETPLACE_COMPOSED_COMMANDS, [
    'prepare-marketplace-plugin-install',
    'submit-marketplace-plugin-operation',
    'get-marketplace-operation',
  ]);
  const source = fs.readFileSync(new URL('./pp-cli-go/marketplace_install.go', import.meta.url), 'utf8');
  for (const command of MARKETPLACE_COMPOSED_COMMANDS) assert.ok(source.includes(`"/${command}/{pluginId}`), command);
  // Reads skip the response cache. The command reads no credential and sets
  // no header: the generated client sends the terminal session credential,
  // and the account token stays in the app.
  assert.match(source, /c\.NoCache = true/);
  assert.ok(!/os\.Getenv|Header\.Set|x-app-id|Authorization/.test(source));
});

test('the build runs the composed command tests when the tree has them', () => {
  const tree = generatedTree();
  try {
    assert.equal(composedCommandTestArgs(tree.root), null);
    patchMarketplacePluginCommands(tree.root);
    assert.deepEqual(composedCommandTestArgs(tree.root), [
      'test',
      './internal/cli/',
      '-count=1',
      '-run',
      'MarketplaceInstall|InstallMarketplacePlugin',
    ]);
  } finally {
    fs.rmSync(tree.root, { recursive: true, force: true });
  }
});

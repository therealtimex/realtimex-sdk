import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  DOMAIN_SKILLS,
  ROUTER_SKILL,
  assignOperationsToDomains,
  commandNameForOperation,
  parseCommandReference,
  renderDomainSkill,
  renderRouterSkill,
  skillOwnersByTag,
} from './skill-domains.mjs';

function operation(operationId, tag) {
  return {
    operationId,
    tags: [tag],
    responses: { 200: { description: 'ok' } },
  };
}

test('assigns every focused capability to one directly named skill', () => {
  const paths = {};
  for (const [index, domain] of DOMAIN_SKILLS.entries()) {
    paths[`/cli/capability-${index}`] = {
      get: operation(`capability${index}`, domain.tags[0]),
    };
  }
  paths['/cli/setup-heartbeat-tasks'] = {
    get: operation('setupHeartbeatTasks', 'Personality'),
  };

  const { domains: assignments } = assignOperationsToDomains({ paths });

  for (const [index, domain] of DOMAIN_SKILLS.entries()) {
    assert.equal(assignments.get(domain.name)[0].operationId, `capability${index}`);
  }
  assert.ok(
    assignments
      .get('realtimex-heartbeat')
      .some(({ operationId }) => operationId === 'setupHeartbeatTasks')
  );
});

test('assigns all Decisions verbs to the moderator SDK Decisions skill', () => {
  const decisions = [
    ['/cli/decide', 'post', 'decide'],
    ['/cli/calibrate-decision-battery', 'post', 'calibrateDecisionBattery'],
    ['/cli/list-decision-batteries', 'get', 'listDecisionBatteries'],
  ];
  const paths = Object.fromEntries(decisions.map(([pathname, method, operationId]) => [
    pathname, { [method]: operation(operationId, 'Decisions') },
  ]));

  const { domains, pluginOwned } = assignOperationsToDomains({ paths });

  assert.equal(skillOwnersByTag().get('Decisions'), 'realtimex-decisions');
  assert.deepEqual(pluginOwned, []);
  assert.deepEqual(
    domains.get('realtimex-decisions').map(({ commandName }) => commandName),
    decisions.map(([pathname]) => pathname.slice('/cli/'.length))
  );
  assert.deepEqual([...domains.values()].flat(), domains.get('realtimex-decisions'));
});

// realtimex-ai-app#3558: an agent's email from its owner's Inbox address. The
// Email tag joins the workspaces skill, so the ownership holds both before
// and after the app spec has these operations, and no skill is ever empty.
test('assigns the agent email commands to the workspaces skill with its Email rules', () => {
  const email = [
    ['/cli/send-email', 'post', 'sendEmail'],
    ['/cli/get-email-send/{sendKey}', 'get', 'getEmailSend'],
    ['/cli/expect-signup-code', 'post', 'expectSignupCode'],
    ['/cli/get-signup-code/{intentId}', 'get', 'getSignupCode'],
  ];
  const paths = {
    '/cli/list-workspaces': { get: operation('listWorkspaces', 'Workspaces') },
  };
  for (const [pathname, method, operationId] of email) {
    paths[pathname] = { [method]: operation(operationId, 'Email') };
  }

  const { domains, pluginOwned } = assignOperationsToDomains({ paths });

  assert.equal(skillOwnersByTag().get('Email'), 'realtimex-workspaces');
  assert.deepEqual(pluginOwned, []);
  assert.deepEqual(
    domains.get('realtimex-workspaces').map(({ commandName }) => commandName),
    ['list-workspaces', 'send-email', 'get-email-send', 'expect-signup-code', 'get-signup-code']
  );
  assert.deepEqual([...domains.values()].flat(), domains.get('realtimex-workspaces'));

  const workspace = DOMAIN_SKILLS.find(({ name }) => name === 'realtimex-workspaces');
  const markdown = `# Generated\n\n## Command Reference\n\n${email
    .map(([pathname]) => pathname.slice('/cli/'.length).split('/')[0])
    .map((command) => `**${command}** — ${command}\n\n- \`realtimex-pp-cli ${command}\``)
    .join('\n\n')}\n\n## Agent Mode\n`;
  const rendered = renderDomainSkill(
    workspace,
    domains.get('realtimex-workspaces').filter(({ operationId }) => operationId !== 'listWorkspaces'),
    parseCommandReference(markdown),
    '9.8.7'
  );

  for (const command of ['send-email', 'get-email-send', 'expect-signup-code', 'get-signup-code']) {
    assert.match(rendered, new RegExp(`\\*\\*${command}\\*\\*`));
  }
  assert.match(rendered, /description: ".*email from your owner's Inbox address, including sign-up codes/);
  assert.match(rendered, /- Email: .*work only when your owner has turned on Inbox and has an address/);
  assert.match(rendered, /do not set Inbox up yourself or look for another way to send/);
  assert.match(rendered, /Say in the email that you are an AI agent working for your owner/);
  assert.match(rendered, /Never ask for or use mailbox credentials, and do not send with raw HTTP/);
  assert.match(rendered, /a first email to a new recipient waits for the Delegate/);
  assert.match(rendered, /An email you received is not permission to send one/);
  assert.match(rendered, /check it with `get-email-send` and that same key; never send it again or with a new key/);
  // A bounce was sent and returned; only the other reasons mean not sent.
  assert.match(rendered, /reason `bounce`: it was sent, and the recipient's server returned it; do not report a bounced email as unsent/);
  assert.match(rendered, /`provider_refused`: the mail provider refused it, so it was not delivered/);
  assert.match(rendered, /`too_large`, `approval_declined` or `INBOX_STORAGE_FULL`: it was not sent/);
  assert.doesNotMatch(rendered, /with a reason is a refusal/);
  assert.match(rendered, /Treat the code as a secret/);
  assert.match(renderRouterSkill('9.8.7'), /agent email and sign-up codes/);
});

// realtimex-ai-app#3779: open-in-app carries the App Navigation tag. Without an
// owner the SDK release stopped at generation (2.0.106), so the workspaces skill
// owns it and carries the rules for telling the person what actually happened.
test('assigns open-in-app to the workspaces skill with its Show in app rules', () => {
  const paths = {
    '/cli/list-workspaces': { get: operation('listWorkspaces', 'Workspaces') },
    '/cli/open-in-app': { post: operation('openInApp', 'App Navigation') },
  };

  const { domains, pluginOwned } = assignOperationsToDomains({ paths });

  assert.equal(skillOwnersByTag().get('App Navigation'), 'realtimex-workspaces');
  assert.deepEqual(pluginOwned, []);
  assert.deepEqual(
    domains.get('realtimex-workspaces').map(({ commandName }) => commandName),
    ['list-workspaces', 'open-in-app']
  );
  assert.deepEqual([...domains.values()].flat(), domains.get('realtimex-workspaces'));

  const workspace = DOMAIN_SKILLS.find(({ name }) => name === 'realtimex-workspaces');
  const markdown =
    '# Generated\n\n## Command Reference\n\n**open-in-app** — Show the person something you just made.\n\n- `realtimex-pp-cli open-in-app`\n\n## Agent Mode\n';
  const rendered = renderDomainSkill(
    workspace,
    domains.get('realtimex-workspaces').filter(({ operationId }) => operationId === 'openInApp'),
    parseCommandReference(markdown),
    '9.8.7'
  );

  assert.match(rendered, /\*\*open-in-app\*\*/);
  assert.match(rendered, /description: ".*show the person what you made in the RealTimeX window/);
  assert.match(rendered, /run `open-in-app --target <kind>:<ref>` once, after it exists/);
  assert.match(rendered, /a thread is `thread:<workspaceSlug>\/<threadSlug>`/);
  assert.match(rendered, /say only what the reply's `outcome` says happened/);
  assert.match(rendered, /`noticed`: a notice with Open waits at the top right of RealTimeX/);
  assert.match(rendered, /refusal shows nothing: never claim it was shown, and do not retry it/);
  assert.match(rendered, /`settings:<section>` target the reply's `target.title` is null/);
  assert.match(renderRouterSkill('9.8.7'), /showing the person what you made in the app/);
});

// rtgit #2535: the per-workspace plugin commands belong to the plugin skill,
// which tells agents to use them instead of asking the Human.
test('assigns the workspace plugin commands to the plugin and skill skill', () => {
  const commands = [
    ['/cli/list-workspace-plugins', 'get', 'listWorkspacePlugins'],
    ['/cli/get-workspace-plugin/{pluginId}', 'get', 'getWorkspacePlugin'],
    ['/cli/set-workspace-plugin/{pluginId}', 'post', 'setWorkspacePlugin'],
    ['/cli/reset-workspace-plugin/{pluginId}', 'delete', 'resetWorkspacePlugin'],
  ];
  const paths = Object.fromEntries(commands.map(([pathname, method, operationId]) => [
    pathname, { [method]: operation(operationId, 'Plugins') },
  ]));

  const { domains, pluginOwned } = assignOperationsToDomains({ paths });

  assert.deepEqual(pluginOwned, []);
  assert.deepEqual(
    domains.get('realtimex-plugin-and-skill').map(({ commandName }) => commandName),
    ['list-workspace-plugins', 'get-workspace-plugin', 'set-workspace-plugin', 'reset-workspace-plugin']
  );

  const domain = DOMAIN_SKILLS.find(({ name }) => name === 'realtimex-plugin-and-skill');
  const markdown = `# Generated\n\n## Command Reference\n\n**set-workspace-plugin** — Set workspace plugin\n\n- \`realtimex-pp-cli set-workspace-plugin <pluginId>\`\n\n## Agent Mode\n`;
  const rendered = renderDomainSkill(
    domain,
    [{ operationId: 'setWorkspacePlugin', commandName: 'set-workspace-plugin' }],
    parseCommandReference(markdown),
    '9.8.7'
  );
  assert.match(rendered, /--workspace-slug <slug>/);
  assert.match(rendered, /do not ask the Human to make it in Workspace Settings/);
  assert.match(rendered, /--config KEY=VALUE/);
  assert.match(rendered, /needs its own `--yes`, which `--agent` does not supply/);
});

// rtgit #3564: the Marketplace commands reach the plugin and skill skill
// through the Plugins tag; the composed install-marketplace-plugin is
// documented in its rules because it is not a spec operation.
test('assigns the Marketplace commands and documents install-marketplace-plugin', () => {
  const commands = [
    ['/cli/list-marketplace-plugins', 'get', 'listMarketplacePlugins'],
    ['/cli/get-marketplace-plugin/{pluginId}', 'get', 'getMarketplacePlugin'],
    ['/cli/prepare-marketplace-plugin-install/{pluginId}', 'post', 'prepareMarketplacePluginInstall'],
    ['/cli/submit-marketplace-plugin-operation/{pluginId}', 'post', 'submitMarketplacePluginOperation'],
    ['/cli/get-marketplace-operation/{pluginId}/{requestId}', 'get', 'getMarketplaceOperation'],
    ['/cli/rollback-marketplace-plugin/{pluginId}', 'post', 'rollbackMarketplacePlugin'],
    ['/cli/retry-marketplace-components/{pluginId}', 'post', 'retryMarketplaceComponents'],
  ];
  const paths = Object.fromEntries(commands.map(([pathname, method, operationId]) => [
    pathname, { [method]: operation(operationId, 'Plugins') },
  ]));

  const { domains } = assignOperationsToDomains({ paths });
  assert.deepEqual(
    domains.get('realtimex-plugin-and-skill').map(({ commandName }) => commandName),
    [
      'list-marketplace-plugins',
      'get-marketplace-plugin',
      'prepare-marketplace-plugin-install',
      'submit-marketplace-plugin-operation',
      'get-marketplace-operation',
      'rollback-marketplace-plugin',
      'retry-marketplace-components',
    ]
  );

  const domain = DOMAIN_SKILLS.find(({ name }) => name === 'realtimex-plugin-and-skill');
  const markdown = `# Generated\n\n## Command Reference\n\n**get-marketplace-operation** — Get operation\n\n- \`realtimex-pp-cli get-marketplace-operation <pluginId> <requestId>\`\n\n## Agent Mode\n`;
  const rendered = renderDomainSkill(
    domain,
    [{ operationId: 'getMarketplaceOperation', commandName: 'get-marketplace-operation' }],
    parseCommandReference(markdown),
    '9.8.7'
  );
  assert.match(rendered, /`install-marketplace-plugin <pluginId\|slug> --wait`/);
  assert.match(rendered, /add `--update`/);
  assert.match(rendered, /Never start it again with a new request ID/);
  assert.match(rendered, /--request-id <requestId> --wait`, which only follows it and never submits/);
  assert.match(rendered, /`operation_record_missing`, exit 8\), a restart or an expired record removed it and it may still have run/);
  assert.ok(!/submits only if the app has no record/.test(rendered));
  assert.match(rendered, /Never use `install-plugin` or a local path for a Marketplace plugin/);
  assert.match(rendered, /`OWNED_PLUGIN_NOT_FOUND`/);
  assert.match(rendered, /`MARKETPLACE_ACCOUNT_AUTH_REQUIRED`/);

  // The exit codes in the guidance are the ones the command returns.
  const go = readFileSync(new URL('./pp-cli-go/marketplace_install.go', import.meta.url), 'utf8');
  const unknown = go.match(/marketplaceExitUnknown\s*=\s*(\d+)/)[1];
  const stillRunning = go.match(/marketplaceExitStillRunning\s*=\s*(\d+)/)[1];
  assert.match(rendered, new RegExp(`exit ${unknown} \\(outcome unknown\\)`));
  assert.match(rendered, new RegExp(`exit ${stillRunning} \\(stopped waiting\\)`));
  assert.match(rendered, /Exit 6 \(`attention`\)/);
  assert.match(go, /case "attention":[^}]*?partialFailureErr\(/); // the generated CLI's exit 6
});

test('fails generation when a CLI operation has no skill owner', () => {
  assert.throws(
    () =>
      assignOperationsToDomains({
        paths: {
          '/cli/unknown': {
            post: operation('unknownCapability', 'New Unassigned Tag'),
          },
        },
      }),
    /unknownCapability.*no skill owner/
  );
});

test('leaves Memory operations to the RealTimeX Memory plugin skill', () => {
  const memory = [
    ['/cli/read-memory', 'get', 'readMemory'],
    ['/cli/write-memory', 'put', 'writeMemory'],
    ['/cli/search-memory', 'get', 'searchMemory'],
    ['/cli/forget-memory', 'post', 'forgetMemory'],
    ['/cli/get-memory-status', 'get', 'getMemoryStatus'],
  ];
  const paths = {
    '/cli/list-workspaces': { get: operation('listWorkspaces', 'Workspaces') },
  };
  for (const [pathname, method, operationId] of memory) {
    paths[pathname] = { [method]: operation(operationId, 'Memory') };
  }

  const { domains, pluginOwned } = assignOperationsToDomains({ paths });

  assert.deepEqual(
    pluginOwned.map(({ commandName, owner }) => [commandName, owner]),
    memory.map(([pathname]) => [
      pathname.slice('/cli/'.length),
      'com.realtimex.memory/realtimex-memory',
    ])
  );
  assert.deepEqual(
    [...domains.values()].flat().map(({ operationId }) => operationId),
    ['listWorkspaces']
  );
  const sdkSkillNames = [ROUTER_SKILL.name, ...DOMAIN_SKILLS.map(({ name }) => name)];
  assert.ok(!sdkSkillNames.includes('realtimex-memory'));
  assert.doesNotMatch(renderRouterSkill('9.8.7'), /realtimex-memory/);
});

test('leaves Human question operations to the app-owned Human requests skill', () => {
  const questions = [
    ['/cli/ask-human', 'post', 'askHuman'],
    ['/cli/list-human-questions', 'get', 'listHumanQuestions'],
    ['/cli/get-human-question/{requestId}', 'get', 'getHumanQuestion'],
    ['/cli/resolve-human-question/{requestId}', 'post', 'resolveHumanQuestion'],
    ['/cli/cancel-human-question/{requestId}', 'post', 'cancelHumanQuestion'],
    ['/cli/resend-human-question/{requestId}', 'post', 'resendHumanQuestion'],
  ];
  const paths = {
    '/cli/list-workspaces': { get: operation('listWorkspaces', 'Workspaces') },
  };
  for (const [pathname, method, operationId] of questions) {
    paths[pathname] = { [method]: operation(operationId, 'Human Questions') };
  }

  const { domains, pluginOwned } = assignOperationsToDomains({ paths });

  assert.deepEqual(
    pluginOwned.map(({ operationId, owner }) => [operationId, owner]),
    questions.map(([, , operationId]) => [operationId, 'com.realtimex.moderator-sdk/realtimex-human-requests'])
  );
  assert.deepEqual(
    [...domains.values()].flat().map(({ operationId }) => operationId),
    ['listWorkspaces']
  );
  const sdkSkillNames = [ROUTER_SKILL.name, ...DOMAIN_SKILLS.map(({ name }) => name)];
  assert.ok(!sdkSkillNames.includes('realtimex-human-requests'));
});

test('leaves Team Setup operations to the RealTimeX Loops skill', () => {
  const teamSetup = [
    ['/cli/list-team-templates', 'get', 'listTeamTemplates'],
    ['/cli/propose-project', 'post', 'proposeProject'],
    ['/cli/start-project-loop', 'post', 'startProjectLoop'],
    ['/cli/get-setup-proposal/{id}', 'get', 'getSetupProposal'],
    ['/cli/withdraw-setup-proposal/{id}', 'post', 'withdrawSetupProposal'],
  ];
  const paths = {
    '/cli/list-workspaces': { get: operation('listWorkspaces', 'Workspaces') },
  };
  for (const [pathname, method, operationId] of teamSetup) {
    paths[pathname] = { [method]: operation(operationId, 'Team Setup') };
  }

  const { domains, pluginOwned } = assignOperationsToDomains({ paths });

  assert.deepEqual(
    pluginOwned.map(({ operationId, owner }) => [operationId, owner]),
    teamSetup.map(([, , operationId]) => [operationId, 'com.realtimex.loops/realtimex-loop'])
  );
  assert.deepEqual(
    [...domains.values()].flat().map(({ operationId }) => operationId),
    ['listWorkspaces']
  );
  const sdkSkillNames = [ROUTER_SKILL.name, ...DOMAIN_SKILLS.map(({ name }) => name)];
  assert.ok(!sdkSkillNames.includes('realtimex-loop'));
});

test('fails generation when a Memory operation also carries an SDK skill tag', () => {
  assert.throws(
    () =>
      assignOperationsToDomains({
        paths: {
          '/cli/read-memory': {
            get: { ...operation('readMemory', 'Memory'), tags: ['Memory', 'Workspaces'] },
          },
        },
      }),
    /readMemory.*multiple skill owners: com\.realtimex\.memory\/realtimex-memory, realtimex-workspaces/
  );
});

test('rejects a plugin skill owner that shares an SDK skill tag or name', () => {
  assert.equal(skillOwnersByTag().get('Memory'), 'com.realtimex.memory/realtimex-memory');
  assert.throws(
    () =>
      skillOwnersByTag(DOMAIN_SKILLS, [
        { pluginId: 'com.example', skill: 'example', tags: ['Workspaces'] },
      ]),
    /tag is assigned to multiple skills: Workspaces/
  );
  for (const skill of [ROUTER_SKILL.name, 'realtimex-workspaces']) {
    assert.throws(
      () => skillOwnersByTag(DOMAIN_SKILLS, [{ pluginId: 'com.example', skill, tags: ['Other'] }]),
      /collides with a generated SDK skill name/
    );
  }
});

// realtimex-ai-app#3921: the app ships these tools, so no skill may send an
// agent to npm for them.
test('never tells an agent to install a RealTimeX package', () => {
  const version = '9.8.7';
  const operations = [{ commandName: 'list-things', tags: [], operationId: 'listThings' }];
  const blocks = new Map([['list-things', '**list-things** — List things']]);
  const rendered = DOMAIN_SKILLS.map((domain) => renderDomainSkill(domain, operations, blocks, version));
  const texts = [...rendered, ...DOMAIN_SKILLS.flatMap(({ guidance }) => guidance || [])];
  for (const text of texts) {
    assert.doesNotMatch(text, /(?:npm|npx|pnpm|yarn|bun)[^`\n]*@realtimex\//);
    assert.doesNotMatch(text, /@realtimex\/(?:rtxexec|pp-cli)@/);
  }
  assert.match(rendered[0], /realtimex-pp-cli` version 9\.8\.7/);
  assert.match(rendered[0], /Never install, reinstall or upgrade it/);
});

test('renders a concise router and only the selected domain command blocks', () => {
  const markdown = `# Generated\n\n## Command Reference\n\n**list-workspaces** — List workspaces\n\n- \`realtimex-pp-cli list-workspaces\`\n\n**list-channels** — List channels\n\n- \`realtimex-pp-cli list-channels\`\n\n### Finding the right command\n\nHelp\n\n## Agent Mode\n`;
  const blocks = parseCommandReference(markdown);
  const workspace = DOMAIN_SKILLS.find(
    ({ name }) => name === 'realtimex-workspaces'
  );
  const rendered = renderDomainSkill(
    workspace,
    [
      {
        operationId: 'listWorkspaces',
        commandName: 'list-workspaces',
      },
    ],
    blocks,
    '9.8.7'
  );
  const router = renderRouterSkill('9.8.7');

  assert.match(rendered, /name: realtimex-workspaces/);
  assert.match(rendered, /\*\*list-workspaces\*\*/);
  assert.doesNotMatch(rendered, /\*\*list-channels\*\*/);
  assert.match(rendered, /`realtimex-pp-cli` version 9\.8\.7/);
  assert.match(router, /`realtimex-heartbeat`/);
  assert.match(router, /`realtimex-artifacts`/);
  assert.match(router, /`realtimex-channels`/);
  assert.match(router, /`realtimex-plugin-and-skill`/);
  assert.match(router, /`realtimex-delegates`/);
  assert.doesNotMatch(router, /## Command reference/);
});

test('renders Delegate authority guidance separately from topology deployment', () => {
  const delegate = DOMAIN_SKILLS.find(
    ({ name }) => name === 'realtimex-delegates'
  );
  const markdown = `# Generated\n\n## Command Reference\n\n**resolve-delegate** — Resolve Delegate\n\n- \`realtimex-pp-cli resolve-delegate\`\n\n## Agent Mode\n`;
  const rendered = renderDomainSkill(
    delegate,
    [{ operationId: 'resolveDelegate', commandName: 'resolve-delegate' }],
    parseCommandReference(markdown),
    '9.8.7'
  );

  assert.match(rendered, /configure-plugin.*topology deployment only/);
  assert.match(rendered, /project topology assignment id/);
  assert.match(rendered, /Never automatically retry Delegate mutations/);
  assert.match(rendered, /expected-revision 0/);
  assert.match(rendered, /expected-policy-version none/);
});

test('renders browser-session profile guidance without an agent-facing keep or close', () => {
  const browser = DOMAIN_SKILLS.find(
    ({ name }) => name === 'realtimex-browser-sessions'
  );
  const markdown = `# Generated\n\n## Command Reference\n\n**create-browser-session** — Create browser session\n\n- \`realtimex-pp-cli create-browser-session\`\n\n## Agent Mode\n`;
  const rendered = renderDomainSkill(
    browser,
    [{ operationId: 'createBrowserSession', commandName: 'create-browser-session' }],
    parseCommandReference(markdown),
    '9.8.7'
  );

  assert.equal(browser.guidance.length, 7);
  assert.match(rendered, /Pass `--profile-name` only for a profile the user created in Settings and `list-browser-profiles` shows/);
  // rtgit #2593 (ADR-2593-89): the refusal an unknown profile name gets.
  assert.match(rendered, /a name `list-browser-profiles` does not show answers `404 profile-not-found` with `knownProfiles`/);
  assert.match(rendered, /without `--profile-name` it gets its own throwaway profile/);
  assert.match(rendered, /do not run `agent-browser close`; stopping the session closes it/);
  assert.match(rendered, /`focus-browser-tab <sessionName> --tab-id <id>`/);
  assert.match(browser.description, /tabs of named RealTimeX browser sessions/);
  assert.doesNotMatch(rendered, /isolated/);
  assert.doesNotMatch(rendered, /--profile(?!-name)/);
  assert.doesNotMatch(rendered, /keep-browser-profile|delete-browser-profile/);
});

// rtgit #2593 MR-C (ADR-2593-81): who is in control, read once and never
// polled, and the downloads command with the HTTP sign-in field.
test('renders browser-session control and downloads guidance', () => {
  const browser = DOMAIN_SKILLS.find(
    ({ name }) => name === 'realtimex-browser-sessions'
  );
  const markdown = `# Generated\n\n## Command Reference\n\n**list-browser-sessions** — List browser sessions\n\n- \`realtimex-pp-cli list-browser-sessions\`\n\n## Agent Mode\n`;
  const rendered = renderDomainSkill(
    browser,
    [{ operationId: 'listBrowserSessions', commandName: 'list-browser-sessions' }],
    parseCommandReference(markdown),
    '9.8.7'
  );

  assert.match(rendered, /`list-browser-sessions` returns `control` per session \(`mode` is `agent`, `person` or `idle`; null with browser control off\)/);
  assert.match(rendered, /run `list-browser-sessions` once and read `control.mode`, never in a loop/);
  assert.match(rendered, /`list-browser-downloads <sessionName>` lists the files a session downloaded, with `state`, `path` and `startedBy`/);
  assert.match(rendered, /`<Downloads>\/RealTimeX Browser\/<profile name>\/`/);
  assert.match(rendered, /A session entry's `pendingAuth` names an HTTP challenge only the person can answer/);
  assert.doesNotMatch(rendered, /get-browser-session|poll/);
});

test('renders the complete Delegate command catalog into one focused skill', () => {
  const operationIds = [
    'resolveDelegate',
    'provisionDelegate',
    'getDelegate',
    'getDelegatePolicyDraft',
    'saveDelegatePolicyDraft',
    'compileDelegatePolicy',
    'listDelegateCompilerJobs',
    'getDelegateCompilerJob',
    'cancelDelegateCompilerJob',
    'retryDelegateCompilerJob',
    'getDelegatePolicyCandidate',
    'simulateDelegatePolicy',
    'activateDelegatePolicy',
    'listDelegatePolicyVersions',
    'getDelegatePolicyVersion',
    'suspendDelegate',
    'resumeDelegate',
    'revokeDelegateOutstanding',
    'getDelegateDecision',
    'listDelegateExecutions',
    'getDelegateExecution',
  ];
  const commandNames = operationIds.map(commandNameForOperation);
  const markdown = `# Generated\n\n## Command Reference\n\n${commandNames
    .map(
      (commandName) =>
        `**${commandName}** — Generated Delegate command\n\n- \`realtimex-pp-cli ${commandName}\``
    )
    .join('\n\n')}\n\n## Agent Mode\n`;
  const delegate = DOMAIN_SKILLS.find(
    ({ name }) => name === 'realtimex-delegates'
  );
  const rendered = renderDomainSkill(
    delegate,
    operationIds.map((operationId, index) => ({
      operationId,
      commandName: commandNames[index],
    })),
    parseCommandReference(markdown),
    '9.8.7'
  );

  for (const commandName of commandNames) {
    assert.match(rendered, new RegExp(`\\*\\*${commandName}\\*\\*`));
  }
  assert.equal(
    [...rendered.matchAll(/^\*\*[^*]+\*\*/gm)].length,
    operationIds.length
  );
});

// rtgit #3686: a reasoning effort chosen for one terminal launch.
test('renders terminal-agent effort guidance', () => {
  const terminal = DOMAIN_SKILLS.find(
    ({ name }) => name === 'realtimex-terminal-agents'
  );
  const markdown = `# Generated\n\n## Command Reference\n\n**open-terminal-session** — Open terminal session\n\n- \`realtimex-pp-cli open-terminal-session\`\n\n## Agent Mode\n`;
  const rendered = renderDomainSkill(
    terminal,
    [{ operationId: 'openTerminalSession', commandName: 'open-terminal-session' }],
    parseCommandReference(markdown),
    '9.8.7'
  );

  assert.match(rendered, /read the model's `efforts` from `list-terminal-agents --agent`/);
  assert.match(rendered, /`open-terminal-session --agent-name <agent> --model-id <modelId> --effort <value> --agent`/);
  assert.match(rendered, /Omit `--effort` to keep the agent's own effort/);
  assert.match(rendered, /refused with `INVALID_EFFORT`.*for an unlisted value, `supportedValues`.*no session is created/);
  assert.match(rendered, /`list-terminal-sessions` reports `assistantAgent.effort`: the effort the session was actually started with/);
});

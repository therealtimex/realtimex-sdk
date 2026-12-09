const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);

export const ROUTER_SKILL = {
  name: 'realtimex-moderator-sdk',
  title: 'RealTimeX Moderator SDK Router',
  description:
    'Route RealTimeX API work to the focused workspace (including agent email and sign-up codes), terminal-agent, browser-session, local-app, heartbeat, automation-flow, artifact, channel, webhook, forge-connection, secret-management, Delegate-authority, or plugin-and-skill capability. Use when a request spans capabilities or the correct RealTimeX skill is unclear.',
};

export const DOMAIN_SKILLS = [
  {
    name: 'realtimex-decisions',
    title: 'RealTimeX Decisions',
    description:
      'Run advisory decision-model judgments, list decision batteries, and calibrate battery thresholds with the moderator CLI. Use for batch judgments and battery inspection.',
    tags: ['Decisions'],
    guidance: [
      'Treat decision results as advisory. When fitted is false, only raw probabilities are available; do not treat them as approval.',
      'List batteries before using a named battery. Supply exactly one of battery or questions, and use workspaceSlug for workspace batteries.',
      'Freeform and workspace batteries stay on host. Off-host host batteries require consent for their egress class; do not bypass a denial.',
      'Calibrate in report-only mode before explicitly writing thresholds. A backend-unavailable response requires independent judgment, not a retry loop.',
    ],
  },
  {
    name: 'realtimex-secrets',
    title: 'RealTimeX Secrets',
    description: 'Manage encrypted Login, Card, Identity, SSH key and Secure note items, tags and workspace scope with the moderator CLI. Use saved fields in terminal commands or browser forms through rtxexec.',
    tags: ['Secrets'],
    guidance: [
      'Use realtimex-pp-cli for secret management only. List/get responses contain metadata and references, never values.',
      'Prefer the Secrets settings screen for entering or rotating values. Never put a raw secret in a command argument, shell history, chat, or an agent-created temporary file.',
      'Secrets default to all workspaces. Set workspaceSlugs to an explicit list to restrict execution; an empty list permits no workspace. Management remains app-wide in this single-user app.',
      'Use rtxexec only for execution. Install @realtimex/rtxexec@0.6.0 if unavailable. It uses REALTIMEX_TERMINAL_SESSION_TOKEN and the app-provided local server URL; workspace scope comes from the authenticated session.',
      'The item kinds are login, card, identity, ssh_key and note. Login also covers token-only entries: username, password, apiToken and websites are optional. Use the built-in apiToken field for an API key/token and custom fields for additional values. Tags replace folders. Names shown to people are displayName; name/reference remains stable.',
      'Create/edit values in Settings when possible. For moderator management use --display-name and --kind with --item-stdin containing JSON {"fields":{"password":"..."},"notes":"..."} from a trusted source. Never construct raw-value JSON in an agent command. Custom field definitions use --custom-fields JSON containing name,label,type (text or hidden); their values belong in fields. Omitted fields retain their values; null or empty clears them. Omit notes to retain, use empty notes to clear. Removing a custom definition deletes its stored value.',
      'Use --tags and --websites for comma-separated metadata. Empty --tags= or --websites= clears the list. Browser use requires the destination in allowedOrigins (derived from websites by default). Old --value-stdin and --login-stdin remain compatible; do not combine stdin modes, and never use secret stdin with --dry-run.',
      'List/get shows fieldNames, custom field definitions, hasNotes and references without values. Select a field with secret://name#field, e.g. secret://service#apiToken. Existing unqualified scalar references keep working; Login defaults to password when present, otherwise apiToken; Secure note defaults to notes. Moving a generic value to Password or API key / Token in Settings preserves legacy unqualified and #value references, including future rotations. Cards, Identity and SSH fields should be selected explicitly.',
      'For Card or Identity forms use rtxexec browser-fill secret://name --cdp <port> --tab <target-id> --field number=#card-number --field securityCode=#cvv (choose fields appropriate to the item). Repeat --field only for values needed by the current form. The command fills visible top-level inputs, textareas or selects and never submits. Do not snapshot/read/record filled values; check a non-secret status. A later purchase or form submission requires the user-authorized task scope.',
      'For SSH/Git use rtxexec ssh secret://key -- ssh user@host or rtxexec ssh secret://key -- git fetch origin. Requires OpenSSH. rtxexec creates an owner-restricted temporary key and removes it when the child exits; do not inspect or copy that file. No persistent CLI vault is created. Abrupt machine shutdown or SIGKILL can prevent cleanup. Keep normal host-key checks enabled.',
      'For browser login on Node.js 22+, use agent-browser to prepare the page, then rtxexec browser-tabs --cdp <port>. Pass its exact CDP target ID (not agent-browser t1 aliases) to rtxexec browser-login secret://name --cdp <port> --tab <id> --username-selector <css> --password-selector <css> --submit-selector <css>. Selectors must each match one visible top-level control. No navigation or second vault is created. Iframe forms are not supported.',
      'A Login can offer normal credentials and multiple SSO providers together. ssoCredentialIds lists linked Login IDs; read their metadata with get-secret and match their displayName/description to the website provider buttons (Google, Facebook, X, company SSO). No per-provider instructions or preference is stored. If the match or account choice is ambiguous, ask the user. Navigate with agent-browser first; after reaching the selected provider website, run rtxexec browser-login secret://site --sso secret://provider --cdp <port> --tab <id> with the current selectors. Use the site reference plus --sso, not the provider reference alone, so both items are checked and audited. Without --sso, the site uses its own normal credentials. Already signed-in provider sessions may only need account selection; verify a non-secret success state. The selected provider must permit the actual page origin; do not broaden it to the relying site. Links never copy passwords or automatically follow other SSO links. Manage links with --sso-credential-ids id1,id2; --sso-credential-ids= removes the links without deleting normal fields.',
      'For multi-step login, supply only the current username or password selector; omit submit to fill only. Filled/submitted is not proof of authentication: check a non-secret success state. Let the user complete MFA/CAPTCHA as needed. Do not snapshot, screenshot, record or read field values while credentials are present. Pages may display the username after login.',
      'Do not use agent-browser credential-provider flags on 0.27.0: that version silently ignores them. Use the rtxexec adapter instead. Origin denial requires correcting the saved website policy through normal management, never bypassing it.',
      'Prefer environment or stdin injection: rtxexec --env API_TOKEN=secret://my-token -- program; rtxexec --stdin secret://my-password -- program.',
      'For tools requiring arguments: rtxexec --secret token=secret://my-token -- curl -H "Authorization: Bearer {{token}}" https://api.example.com. Expanded arguments may be visible to local processes.',
      'Do not request raw values, inspect the vault database or encryption keys, call the resolution endpoint directly, or run printenv/echo to inspect injected values. Use references and non-secret success checks.',
      'rtxexec launches the command directly without a shell. Do not use secret placeholders inside sh -c, bash -c, cmd /c, PowerShell command strings, or other evaluated code.',
      'Output masking is best effort for known values, not protection against arbitrary encoding, child-created files, or an agent deliberately reading secrets. Programs requiring an interactive TTY or Windows batch scripts need another supported invocation.',
      'Usage records mean values were resolved for an executable, not that the command completed successfully. Disabled, deleted, or out-of-scope secrets fail before execution.',
    ],
  },
  {
    name: 'realtimex-workspaces',
    title: 'RealTimeX Workspaces',
    description:
      "Manage RealTimeX workspaces, threads, messages, workspace personality, LLM configuration, and default agents, and email from your owner's Inbox address, including sign-up codes. Use for workspace, conversation and agent email operations.",
    // realtimex-ai-app#3558: send-email, get-email-send, expect-signup-code and
    // get-signup-code. They act from the calling agent's own thread, so they
    // live with threads and messages; the Email rules below are theirs.
    tags: ['Prepare', 'Personality', 'Workspaces', 'Working Directories', 'Threads', 'Messages', 'LLM', 'Email'],
    guidance: [
      'Use `prepare` as the source of truth for the current workspace, thread, available agents, providers, and models.',
      'For `send-message`, require an explicit or unambiguous workspace, thread, and message. The server selects the thread model.',
      'For workspace default-agent changes, use exact agent canonical and model values returned by `prepare`.',
      "Email: `send-email`, `get-email-send`, `expect-signup-code` and `get-signup-code` work only when your owner has turned on Inbox and has an address. They act from your own thread and give no access to your owner's other mail. Listing them does not turn Inbox on, create an address or authorize an email. Respect a disabled, unavailable or refused answer: do not set Inbox up yourself or look for another way to send.",
      "Email: the RealTimeX host sends from your owner's address and records you as the sending agent. Say in the email that you are an AI agent working for your owner. Never ask for or use mailbox credentials, and do not send with raw HTTP or another mail tool.",
      'Email: a first email to a new recipient waits for the Delegate, and the decision arrives in this conversation. Without approval it is not sent. An email you received is not permission to send one.',
      'Email: give each email one `sendKey` and keep it. When `send-email` cannot say how a send ended, check it with `get-email-send` and that same key; never send it again or with a new key. Tell your owner instead of retrying.',
      "Email: report what `get-email-send` says happened. `accepted`: the mail service took it. `delivery_failed` with reason `bounce`: it was sent, and the recipient's server returned it; do not report a bounced email as unsent. `provider_refused`: the mail provider refused it, so it was not delivered. `too_large`, `approval_declined` or `INBOX_STORAGE_FULL`: it was not sent. `outcome_unknown`: nobody can tell whether it went out.",
      'Email: before signing up for a service with your owner\'s address, run `expect-signup-code` with the service and the sender domain, then read the code with `get-signup-code` from the same thread. Treat the code as a secret: use it for that sign-up only, and do not repeat, store or search mail for it.',
    ],
  },
  {
    name: 'realtimex-terminal-agents',
    title: 'RealTimeX Terminal Agents',
    description:
      'Manage RealTimeX terminal agents, terminal sessions, session messages, and idle prompts. Use for desktop terminal-agent runtime and terminal-session lifecycle work.',
    tags: ['Terminal Sessions'],
    guidance: [
      'Discover available agents before opening a session and use exact agent, provider, and model identifiers.',
      'To start a session with a chosen reasoning effort, read the model\'s `efforts` from `list-terminal-agents --agent`, then run `open-terminal-session --agent-name <agent> --model-id <modelId> --effort <value> --agent`. `--effort` needs `--model-id` and one of that model\'s `efforts`. Omit `--effort` to keep the agent\'s own effort.',
      'An effort applies to that session only and changes no defaults; for that session it replaces the runtime options saved for the agent. A value the model does not list, or one the installed CLI cannot apply, is refused with `INVALID_EFFORT`, a fixed `reason` and, for an unlisted value, `supportedValues`, and no session is created. Do not retry the same request.',
      '`list-terminal-sessions` reports `assistantAgent.effort`: the effort the session was actually started with, read from the session rather than echoed from the request.',
      'Use list operations before resume, stop, or terminate actions; preserve the exact session identifier.',
      'Respond to an idle prompt only when the reported session and event sequence still match.',
    ],
  },
  {
    name: 'realtimex-browser-sessions',
    title: 'RealTimeX Browser Sessions',
    description:
      'List, create, start, stop, delete and show tabs of named RealTimeX browser sessions. Use for named browser runtime and profile lifecycle work.',
    tags: ['Browser Sessions'],
    guidance: [
      'List browser sessions before lifecycle changes and use the exact returned session name.',
      'Create a named session before starting it; stop it when the task is done and do not delete it to clean up. Pass `--profile-name` only for a profile the user created in Settings and `list-browser-profiles` shows, and a name `list-browser-profiles` does not show answers `404 profile-not-found` with `knownProfiles`; the host removes throwaway sessions after your agent session ends.',
      'A session runs on a profile (a saved sign-in); without `--profile-name` it gets its own throwaway profile. Never substitute terminal-session identifiers for session names.',
      'Before interacting with a tab over CDP, run `focus-browser-tab <sessionName> --tab-id <id>` so it becomes the displayed tab; add `--focus-window` only when the Human should see it.',
      'If you attached `agent-browser` to a session, do not run `agent-browser close`; stopping the session closes it.',
      '`list-browser-sessions` returns `control` per session (`mode` is `agent`, `person` or `idle`; null with browser control off). If a command fails because the person is in control, stop and wait for the hand-back message; to check later, run `list-browser-sessions` once and read `control.mode`, never in a loop.',
      '`list-browser-downloads <sessionName>` lists the files a session downloaded, with `state`, `path` and `startedBy`; files are under `<Downloads>/RealTimeX Browser/<profile name>/`. A session entry\'s `pendingAuth` names an HTTP challenge only the person can answer.',
    ],
  },
  {
    name: 'realtimex-local-apps',
    title: 'RealTimeX Local Apps',
    description:
      'Create, inspect, configure, start, stop, restart, and delete RealTimeX Local Apps. Use for local source, npx, uvx, webhook-trigger, status, log, and lifecycle operations.',
    tags: ['Local Apps'],
    guidance: [
      'List or inspect an app before changing lifecycle or configuration state, and use the exact app identifier returned by the server.',
      'Treat endpoint association and runtime state as server-owned values; confirm status after start, stop, or restart.',
      'Use bounded log reads for diagnosis and require explicit user intent before permanent app deletion.',
    ],
  },
  {
    name: 'realtimex-heartbeat',
    title: 'RealTimeX Heartbeat',
    description:
      'Configure RealTimeX heartbeat scheduling, agents, active hours, timezone, autopilot, and immediate workspace heartbeat runs. Use for recurring HEARTBEAT.md task execution.',
    tags: ['Heartbeat'],
    guidance: [
      'Keep heartbeat instructions in `HEARTBEAT.md`; use the bundled template when creating it.',
      'Inspect the current workspace context before changing heartbeat configuration or triggering tasks.',
      'Use exact task names from `HEARTBEAT.md` when triggering selected heartbeat tasks.',
    ],
  },
  {
    name: 'realtimex-automation-flows',
    title: 'RealTimeX Automation Flows',
    description:
      'Run RealTimeX automation workflows and guided automation-flow commands, including working-directory setup and workspace layout. Use for explicit multi-step automation execution.',
    tags: ['Automation Flows'],
    guidance: [
      'Do not automatically retry workflow timeouts or server errors; report the failure so the user can decide.',
      'Resolve current workspace and thread context before running a flow that depends on them.',
      'Use the explicit generated flow command when one exists; use the generic workflow command only for supported workflow input.',
    ],
  },
  {
    name: 'realtimex-artifacts',
    title: 'RealTimeX Artifacts',
    description:
      'List, publish, inspect, pause, resume, and revoke RealTimeX workspace artifacts. Use for browser-viewable artifact publication and lifecycle management.',
    tags: ['Artifacts'],
    guidance: [
      'Place publishable files or folders under the workspace `artifacts/` directory before publishing.',
      'Use the exact artifact identifier returned by list or publish operations for lifecycle changes.',
      'Treat revoke as the permanent serving-state action and require an explicit target.',
    ],
  },
  {
    name: 'realtimex-channels',
    title: 'RealTimeX Channels',
    description:
      'Create, configure, start, stop, and delete RealTimeX chat channels: who can use them, people and access requests, chats and group rules, limits and pacing, moves between workspaces, pairing codes and channel files. Use for Telegram, Zalo, WhatsApp, Discord, and other channel integrations.',
    tags: ['Channels'],
    guidance: [
      'List channels before changing them and use the exact channel identifier returned by the server.',
      'Read one channel with `get-channel <channelId>` before changing it: it shows its settings, who can use it (`whoCanUse`), its access policies, pending requests and live status. Tokens, app secrets and account sessions are never returned.',
      '`update-channel` changes only the fields you pass. Every other setting, the token and the account session keep their values, so a rename never resets anything. Pass at least one field.',
      'You see and change only channels in workspaces you can reach. Any other channel answers as not found; do not retry it under another id.',
      'Set who can use a channel with `set-channel-access`: `--dm-policy` for private chats and, on Zalo Personal and WhatsApp, `--group-policy`, `--require-mention`, `--reply-mode`, `--add-allow-from`/`--remove-allow-from` for the people you pick and `--add-trusted-members`/`--remove-trusted-members`. Find ids by name with `list-channel-friends` and `list-channel-groups`. Switching to `--dm-policy allowlist` while people can use the agent privately needs `--approved-people keep` or `pause`.',
      'Change one chat with `set-channel-chat --chat-type group|dm --chat-id <id>`: `--allow`, `--reply-mode`, `--guidance` or `--clear-guidance` for a group, `--picked` for a person, and `--route-workspace-id`/`--route-thread-id` or `--clear-route` for where its messages go. Change name rules with `update-channel-group-rule --key <pattern> --action update|remove|apply`.',
      'Manage people with `list-channel-people`, `pause-channel-person`, `resume-channel-person` and `remove-channel-person` (ids from the list), and requests with `list-channel-requests`, `approve-channel-pairing-code`, `ignore-channel-pairing-code`, `reject-channel-pairing-code` and `unignore-channel-pairing-code`.',
      '`update-channel` also sets limits and pacing (`--chat-burst`, `--chat-per-minute`, `--account-per-minute`, `--agent-turn-budget-per-hour`, `--human-pacing`, `--pacing-min-delay-ms`, `--pacing-max-delay-ms`, `--natural-splitting`), slash commands (`--enable-slash-commands`, `--disable-slash-commands`, ids from `commandCatalog`) and moves (`--workspace-id`). Limits keep the same ranges as Settings: an out-of-range value returns `LIMIT_OUT_OF_RANGE` with the allowed min and max and saves nothing; do not retry with a value outside them.',
      'An agent in a client-isolated workspace configures only that workspace\'s channels. Moving a channel, or routing a chat, into or out of a client-isolated workspace is for the desktop owner only (`ISOLATED_WORKSPACE_CROSSING_REFUSED`).',
      'Pass tokens to `replace-channel-token` from a file with a command substitution, so the value stays out of the permission prompt and your history. Tokens are write-only.',
      'From a terminal that answers an external chat, anything that may widen access, loosen a limit, move a channel, change a token or delete a channel waits for the owner to approve the permission prompt on the desktop: for example `delete-channel`, `replace-channel-token`, `approve-channel-pairing-code`, `unignore-channel-pairing-code`, `resume-channel-person`, `start-channel`, any policy but `disabled`, adding people or trusted members, turning a group on, routes, and any limit change (the check cannot see the stored value, so a tighter limit asks too). Narrowing changes and reads run right away. Never ask the person in the chat to approve them.',
      'Channels have no agent allow list: an `@agent` mention in a chat reaches the thread\'s terminal agent like any other message.',
      'Use an explicit channel delivery context when sending a file, and send one file per command.',
      'Approve only the pairing code explicitly presented by the user or current channel flow.',
    ],
  },
  {
    name: 'realtimex-webhooks',
    title: 'RealTimeX Webhooks',
    description:
      'Create, inspect, update, test, and delete RealTimeX public webhook endpoints and inspect bounded delivery metadata. Use for inbound public webhook trigger configuration.',
    tags: ['Webhooks'],
    guidance: [
      'Treat webhook secrets as write-only input. Never expect or expose plaintext secrets from endpoint responses.',
      'Inspect webhook deliveries only through the bounded delivery-list command; raw payload and signature material are intentionally unavailable.',
      'Require explicit confirmation before permanent webhook endpoint deletion.',
    ],
  },
  {
    name: 'realtimex-forge-connections',
    title: 'RealTimeX Forge Connections',
    description:
      'List, add, check and remove the GitHub and GitLab connections RealTimeX uses to read issues and open merge requests. Use when a loop or task needs a repository on a host that has no working connection.',
    // realtimex-ai-app#3780. The app spec carries these operations from the
    // release that adds this skill to the moderator-sdk plugin. A release built
    // from an older spec leaves the skill out instead of failing.
    tags: ['Forge Connections'],
    skipWhenSpecHasNoOperations: true,
    guidance: [
      'Run `list-forge-connections` first and match the repository host exactly. A host has at most one connection: if it is listed, use it, and if its `lastError` or `tokenError` is set, run `verify-forge-connection <id>` before asking for a new token.',
      'A forge token is write-only: no command returns it. Never ask the Human to paste a token into chat, never type one into a command or a file, and never run `create-forge-connection` with `--dry-run`, which prints the request.',
      'If the Human is signed in to the host with `gh` or `glab` (`gh auth status --hostname <host>`, `glab auth status --hostname <host>`), ask whether to use that sign-in, then pass it without reading it: `create-forge-connection --provider github --host <host> --token "$(gh auth token --hostname <host>)" --agent`, or `--provider gitlab --host <host> --token "$(glab config get token --host <host>)" --agent`.',
      'Otherwise ask the Human to save the token as a RealTimeX secret (Settings > Secrets, a Login with the API key / Token field) and tell you its name, then run `rtxexec --secret token=secret://<name>#apiToken -- realtimex-pp-cli create-forge-connection --provider <github|gitlab> --host <host> --token {{token}} --agent`. The Human can also add the connection in Settings > Git forges.',
      '`create-forge-connection` checks the token with the host and saves nothing when the host refuses it (`FORGE_AUTH_INVALID`). A 409 means the host already has a connection: use or verify that one. A refused, revoked or expired token needs a new one from the Human; do not retry with the same token.',
      'Delete a connection only when the Human asks for it, with `delete-forge-connection <id> --confirm-destructive true --agent`. Loops and workspaces that use that host lose access until it is connected again.',
    ],
  },
  {
    name: 'realtimex-plugin-and-skill',
    title: 'RealTimeX Plugins and Skills',
    description:
      'Manage RealTimeX plugins and agent skills, including configuration, enablement, reload, installation, Marketplace install and update, promotion, and workspace skill state. Use for plugin and skill administration.',
    tags: ['Plugins', 'Agent Skills'],
    guidance: [
      'List plugins or skills before changing them and use the exact returned identifier.',
      'Inspect a plugin schema before configuration and never invent configuration keys.',
      'After reloading agent skills, reload the caller skill context before relying on changed instructions.',
      'To turn a plugin on or off in one workspace or change its workspace settings, use `list-workspace-plugins`, `get-workspace-plugin`, `set-workspace-plugin` and `reset-workspace-plugin` with `--workspace-slug <slug>`. Do not use the global `enable-plugin`, `disable-plugin` or `configure-plugin` for a one-workspace change, and do not ask the Human to make it in Workspace Settings.',
      'Run `get-workspace-plugin` before `set-workspace-plugin` and set only keys from its `setupSchema`. Use `--enabled true` or `--enabled false` for the selection. Use repeated `--config KEY=VALUE`, or one `--config-json \'<object>\'`, to change settings; settings you leave out keep their values. Secret fields are refused: ask the Human to set them in Workspace Settings → Plugins.',
      'In the read-back, `workspaceEnabled` is the saved selection and `enabled` the effective state; a global disable or activation pause can make them differ. `provisioning` is always null, so confirm what a plugin provisioned through its own status.',
      '`reset-workspace-plugin` removes the selection and every workspace setting, including secrets set in Workspace Settings. It needs its own `--yes`, which `--agent` does not supply. Record `get-workspace-plugin` first, and prefer `set-workspace-plugin` to put back an earlier state.',
      'To install a Marketplace plugin the signed-in account owns, run `install-marketplace-plugin <pluginId|slug> --wait`; add `--update` to update an existing Marketplace installation. It prepares, submits and follows the install in the app. Exit 0 means installed, or already at the latest release (`state: current`, nothing submitted). It works only from a managed RealTimeX terminal session; purchases stay in the app, so `OWNED_PLUGIN_NOT_FOUND` means the account does not own the plugin. `MARKETPLACE_ACCOUNT_AUTH_REQUIRED` means the Human must sign in to the desktop app. Never use `install-plugin` or a local path for a Marketplace plugin.',
      'Keep the `requestId` that `install-marketplace-plugin` prints before it submits. After exit 8 (outcome unknown), exit 9 (stopped waiting) or an interruption, check `get-marketplace-operation <pluginId> <requestId>`, or follow it with `install-marketplace-plugin <pluginId> --request-id <requestId> --wait`, which only follows it and never submits. If the app has no record of the request (`operation_record_missing`, exit 8), a restart or an expired record removed it and it may still have run: check `get-marketplace-plugin <pluginId>`, and start a new install without `--request-id` only once you know it did not run. Never start it again with a new request ID before you know the first outcome.',
      'Use `list-marketplace-plugins --owned` for the owned plugins with installed and latest versions, and `get-marketplace-plugin` for one plugin\'s ownership, installed version, receipt and workspace redeploy record. The app reports an update of a workspace-provision plugin as `succeeded` (exit 0) only once its workspace redeploy is `ready`; otherwise it ends in `attention`. Exit 6 (`attention`) means the plugin changed but needs repair: inspect it, then use `retry-marketplace-components` or `rollback-marketplace-plugin`. The preflight does not report components or permissions (`available: false`); do not describe them as checked.',
    ],
  },
  {
    name: 'realtimex-delegates',
    title: 'RealTimeX Delegates',
    description:
      'Manage RealTimeX Delegate scope bindings, policy drafts and compiler jobs, activation, lifecycle, decisions, and executions. Use for explicit Human-representing Delegate authority administration.',
    tags: ['Delegates'],
    guidance: [
      'Treat `configure-plugin` as topology deployment only; it does not grant, activate, suspend, resume, or revoke Delegate authority.',
      'Always supply the explicit native scope identifier: global topology registry id, project topology assignment id, or numeric Workspace Team database id.',
      'Inspect the Delegate, draft, compiler job, or execution before dependent mutations, and preserve every server-returned id and revision exactly.',
      'Never automatically retry Delegate mutations after a timeout, network error, 429, or 5xx response. Read authoritative state before deciding whether a manual repeat is safe.',
      'Use `expected-revision 0` for the first draft save and `expected-policy-version none` only when no policy is active.',
      'Supply exact instance confirmation where required. Do not invent confirmation or refresh stale activation revisions automatically.',
      'Poll compiler jobs and pending decisions with the generated GET commands; polling must not create work or authority.',
    ],
  },
];

// Tags whose agent instructions ship with a RealTimeX plugin skill. Their
// operations stay realtimex-pp-cli commands, but no SDK skill documents them:
// the host provisions the plugin skill only where the plugin is enabled, and a
// second SDK copy would compete with it and drift from its rules.
export const PLUGIN_SKILL_OWNERS = [
  {
    pluginId: 'com.realtimex.memory',
    skill: 'realtimex-memory',
    tags: ['Memory'],
  },
  {
    pluginId: 'com.realtimex.moderator-sdk',
    skill: 'realtimex-human-requests',
    tags: ['Human Questions'],
  },
];

const OPERATION_DOMAIN_OVERRIDES = {
  setupHeartbeatTasks: 'realtimex-heartbeat',
};

export function commandNameForOperation(operationId) {
  return operationId
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/_/g, '-')
    .toLowerCase();
}

function pluginOwnerName(owner) {
  return `${owner.pluginId}/${owner.skill}`;
}

export function skillOwnersByTag(domains = DOMAIN_SKILLS, pluginOwners = PLUGIN_SKILL_OWNERS) {
  const sdkSkillNames = new Set([ROUTER_SKILL.name, ...domains.map(({ name }) => name)]);
  const ownersByTag = new Map();
  const claim = (tag, owner) => {
    if (ownersByTag.has(tag)) {
      throw new Error(`OpenAPI tag is assigned to multiple skills: ${tag}`);
    }
    ownersByTag.set(tag, owner);
  };
  for (const domain of domains) {
    for (const tag of domain.tags) claim(tag, domain.name);
  }
  for (const owner of pluginOwners) {
    if (sdkSkillNames.has(owner.skill)) {
      throw new Error(`Plugin skill ${pluginOwnerName(owner)} collides with a generated SDK skill name`);
    }
    for (const tag of owner.tags) claim(tag, pluginOwnerName(owner));
  }
  return ownersByTag;
}

/**
 * Gives every CLI operation exactly one owner. `domains` maps each generated
 * SDK skill to the operations it documents; `pluginOwned` lists operations
 * documented by a plugin skill, which the generator must not render.
 */
export function assignOperationsToDomains(spec, prefix = '/cli') {
  const ownersByTag = skillOwnersByTag();
  const pluginOwnerNames = new Set(PLUGIN_SKILL_OWNERS.map(pluginOwnerName));

  const assignments = new Map(DOMAIN_SKILLS.map((domain) => [domain.name, []]));
  const pluginOwned = [];
  const seenOperationIds = new Set();
  const failures = [];

  for (const [pathname, pathItem] of Object.entries(spec.paths || {})) {
    if (prefix && !pathname.startsWith(prefix)) continue;
    for (const [method, operation] of Object.entries(pathItem || {})) {
      if (!HTTP_METHODS.has(method) || !operation?.operationId) continue;
      if (seenOperationIds.has(operation.operationId)) {
        failures.push(`duplicate operationId ${operation.operationId}`);
        continue;
      }
      seenOperationIds.add(operation.operationId);

      const override = OPERATION_DOMAIN_OVERRIDES[operation.operationId];
      const candidates = new Set(
        override
          ? [override]
          : (operation.tags || []).map((tag) => ownersByTag.get(tag)).filter(Boolean)
      );
      if (candidates.size !== 1) {
        failures.push(
          `${method.toUpperCase()} ${pathname} (${operation.operationId}) has ${
            candidates.size ? `multiple skill owners: ${[...candidates].join(', ')}` : 'no skill owner'
          }; tags: ${(operation.tags || []).join(', ') || '(none)'}`
        );
        continue;
      }
      const ownerName = [...candidates][0];
      const assigned = {
        operationId: operation.operationId,
        commandName: commandNameForOperation(operation.operationId),
        method: method.toUpperCase(),
        pathname,
        tags: operation.tags || [],
      };
      if (pluginOwnerNames.has(ownerName)) {
        pluginOwned.push({ ...assigned, owner: ownerName });
        continue;
      }
      if (!assignments.has(ownerName)) {
        failures.push(`${operation.operationId} overrides to unknown skill ${ownerName}`);
        continue;
      }
      assignments.get(ownerName).push(assigned);
    }
  }

  if (failures.length) {
    throw new Error(`CLI skill ownership validation failed:\n- ${failures.join('\n- ')}`);
  }
  if (!seenOperationIds.size) {
    throw new Error(`No CLI operations found under ${prefix || '(all paths)'}`);
  }
  return { domains: assignments, pluginOwned };
}

/**
 * The domain skills a release renders. A domain marked
 * skipWhenSpecHasNoOperations is left out when the spec has none of its
 * operations yet; any other domain is kept, so renderDomainSkill still fails
 * when it has none.
 */
export function domainsToRender(assignments, domains = DOMAIN_SKILLS) {
  return domains.filter(
    (domain) =>
      !domain.skipWhenSpecHasNoOperations || (assignments.get(domain.name) || []).length > 0
  );
}

export function parseCommandReference(markdown) {
  const section = markdown.match(/(?:^|\n)## Command Reference\s*\n([\s\S]*?)(?=\n## |$)/);
  if (!section) throw new Error('Generated Printing Press skill has no Command Reference section.');

  const blocks = new Map();
  for (const match of section[1].matchAll(/(?:^|\n)(\*\*([^*]+)\*\*[\s\S]*?)(?=\n\*\*|\n### |$)/g)) {
    blocks.set(match[2].trim(), match[1].trim());
  }
  if (!blocks.size) throw new Error('Generated Printing Press skill has no command blocks.');
  return blocks;
}

function renderFrontmatter(skill) {
  return `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\nallowed-tools: "Read Bash"\nmetadata:\n  openclaw:\n    requires:\n      bins:\n        - realtimex-pp-cli\n---`;
}

function renderSharedUsage(version) {
  return `## CLI setup\n\nThis skill uses \`realtimex-pp-cli\` version ${version}. Before using its commands:\n\n\`\`\`bash\nrealtimex-pp-cli --version\n\`\`\`\n\nIf it is missing or does not report \`realtimex-pp-cli ${version}\`, install the pinned version:\n\n\`\`\`bash\nnpm install -g @realtimex/pp-cli@${version}\n\`\`\`\n\nFor requests about the current workspace or thread, resolve context first:\n\n\`\`\`bash\nrealtimex-pp-cli prepare --agent\n\`\`\``;
}

export function renderDomainSkill(domain, operations, commandBlocks, version) {
  const selectedBlocks = [];
  const operationByCommand = new Map(
    operations.map((operation) => [operation.commandName, operation])
  );
  for (const [commandName, block] of commandBlocks) {
    if (operationByCommand.has(commandName)) selectedBlocks.push(block);
  }
  const missingCommands = [...operationByCommand.keys()].filter(
    (commandName) => !commandBlocks.has(commandName)
  );
  // A templated dispatcher route can own aliases without producing a literal CLI command.
  const unexpectedMissing = missingCommands.filter(
    (commandName) => commandName !== 'run-automation-flow'
  );
  if (unexpectedMissing.length) {
    throw new Error(
      `${domain.name} is missing generated command blocks: ${unexpectedMissing.join(', ')}`
    );
  }
  if (!selectedBlocks.length) {
    throw new Error(`${domain.name} has no generated command blocks.`);
  }

  return `${renderFrontmatter(domain)}\n\n# ${domain.title}\n\n${domain.description}\n\n${renderSharedUsage(version)}\n\n## Command reference\n\n${selectedBlocks.join('\n\n')}\n\n## Domain rules\n\n${domain.guidance.map((rule) => `- ${rule}`).join('\n')}\n\n## Shared constraints\n\n- Run documented commands with \`--agent\`.\n- Use exact identifiers returned by \`prepare\` or the relevant list/get command; do not guess values.\n- Do not bypass the CLI with raw HTTP calls. If a required operation is absent, report that limitation.\n- Ask one concise clarification when required target context is missing or ambiguous.\n`;
}

export function renderRouterSkill(version, domains = DOMAIN_SKILLS) {
  const rows = domains.map(
    (domain) => `| \`${domain.name}\` | ${domain.description} |`
  ).join('\n');
  return `${renderFrontmatter(ROUTER_SKILL)}\n\n# ${ROUTER_SKILL.title}\n\nUse this router to select the smallest RealTimeX skill that owns the requested operation. Load more than one focused skill only when the request crosses domains.\n\n${renderSharedUsage(version)}\n\n## Skill routing\n\n| Skill | Use for |\n| --- | --- |\n${rows}\n\n## Cross-domain requests\n\n1. Resolve the current workspace or thread with \`prepare --agent\` when needed.\n2. Execute read/discovery operations before dependent mutations.\n3. Pass exact server-returned identifiers between focused skills.\n4. Keep destructive actions explicit and confirm the target before execution.\n\nThe focused skills contain the command references and domain-specific safety rules. This router intentionally does not duplicate their full command inventory.\n`;
}

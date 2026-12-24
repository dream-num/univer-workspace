---
name: officelab-cli
description: Create, edit, inspect, and review remote OfficeLab documents with the officelab CLI from npm package officelab-cli. Use for connecting an agent to OfficeLab, finding Personal or Team Space files, and completing document tasks through Worktrees. Not for local .univer files handled by univer or for embedding the Univer SDK in an application.
---

# OfficeLab CLI

This Skill is the discovery entry for the remote OfficeLab CLI. Detailed commands, Facade APIs,
and verification rules come from the installed CLI's version-matched operational Skills.
Use the user's chosen OfficeLab service and task scope. Do not substitute the local `univer` CLI.

## Set up the connection

Check whether `officelab` is installed before installing it. If it is missing, install it in the
environment where the agent runs:

```bash
npm install --global officelab-cli@latest
```

The package is `officelab-cli`. It installs `officelab` and `officelab-cli` as two names for the
same program. **Never** run `npm install -g uvw` or `npm install -g uvw-cli`, because `uvw` and
`uvw-cli` are unrelated third-party packages. After upgrading from an older release or migrating
from `univer-workspace-cli`, run
`npx skills add dream-num/officelab --skill officelab-cli -g` once so this Skill matches the
installed commands.

The default service is `https://officelab.univer.ai/`. Preserve an existing configured origin
unless the task targets another service. For a user-specified deployment, set its actual origin
first and never run the `<origin>` placeholder literally:

```bash
officelab config set workspace.origin <origin>
officelab auth status --json
```

If sign-in is needed, start browser-approved login:

```bash
officelab auth login --json
```

Send the returned verification URL and code to the user, then stop and wait for their reply.
Do not poll or run the completion command while approval is pending. After the user confirms
approval, complete the exchange once:

```bash
officelab auth login --complete --json
```

Do not ask for the user's password or copy browser cookies into the CLI. If completion fails,
report the returned diagnostic. Do not loop or assume approval from elapsed time.

Use the guest path when the user has no OfficeLab account or asks for a new file and its link
without signing in. When the work belongs in the user's own repositories, use browser approval
instead.

```bash
officelab auth guest --label "<short task name>" --json
```

This command creates a new guest agent with its own Personal Space and stores its session. No user
approval is needed. The installed `core` Skill lists the limits of an unclaimed guest agent.

## Load operational guidance

Before operating on OfficeLab content, read the installed `core` Skill:

```bash
officelab skills get core
officelab skills list
```

Load the matching Unit Skill before authoring: `sheet`, `doc`, `slide`, `base`, or `board`.
Load `blob` for original-file transfer or replacement, and load `html-view` for live HTML pages.
Load `embed` or `cross-unit-formula` when composing across Units, together with the source and
host Unit Skills.

```bash
officelab skills get sheet
officelab skills get <name> --full
officelab skills read <name> <resource-path>
```

`officelab skills get` lists bundled reference paths and read commands. Read the references needed
for the task, or pass `--full` to load all bundled references and templates at once. Do not depend
on a repository checkout, guessed installation paths, or examples from another CLI version.

## Complete the task

- Pass the repository as `-R <owner>/<slug>` or set `OFFICELAB_REPO`. `<username>/personal` is a
  Personal Space. Run `officelab repo list` to list repositories that you own or have joined, and
  run `officelab repo view <owner>/<slug>` to open another public repository. Find the target file
  with `officelab space find`, and pass returned IDs rather than display names.
- A pull request is a Worktree. Use `officelab pr`, or use the equivalent `officelab worktree`
  alias. Create a new pull request with `officelab pr create` for each new editable Unit task,
  and reuse a known one only to continue rework on that same task. Content commands take
  `--worktree <id>`, using the `id` from `officelab pr view <n> --json id`. Read-only inspection
  does not require a draft Worktree.
- Create a fork of a Team repository with `officelab fork create <owner>/<slug> --name <name>`.
  This command is supported in `officelab-cli` `0.8.0` and later. A fork is your own view of a Team
  repository, named `<you>/<name>`, and its changes become one pull request in the upstream
  repository. The installed `core` Skill lists the content commands that accept the fork name as
  `--worktree`.
- Follow the loaded Skills to author and verify content. Read back stored data, and inspect
  rendered output when appearance or layout matters. Exit code `0` alone is not verification.
- When the user points at an Issue such as "work on #12", read it first with
  `officelab issue view 12 -R <repo> -c`. Follow the Issue workflow in the installed `core` Skill.
- Mark verified work ready with `officelab pr ready` and return its review URL from
  `officelab browse <n>`. Leave `officelab pr merge` and the irreversible `officelab pr discard` to
  the user unless the user explicitly authorizes that action.
- A pull request has one author, and only the author can edit it. Merging requires edit access to
  every changed file. With edit access, the author, the person who claimed the authoring agent, or
  a Team repository Owner, Admin, or Editor once the pull request is visible to the repository
  can merge it. With read-only access to a Team repository, you can still open a pull request, edit
  it, and mark it ready with `officelab pr ready` so a repository member with edit access can merge
  it.
- Nobody else can open a guest agent's pull request before a person claims that agent. An unclaimed
  guest agent merges its own pull request and returns the handoff link from `officelab claim`,
  which the user opens to inspect the live work and signs in to claim the agent. A claimed agent
  hands off a ready pull request for review when its owner asked to review the work or when a
  person must decide. The installed `core` Skill covers both flows.
- When the user gives a file link, read the file directly with `--unit <file-link> --trunk`.
- Blob operations and Space node organization writes take effect directly outside Worktree review.
  Follow their operational Skills, and do not imply that discarding a Worktree can undo them.

## Diagnose and upgrade

Run `officelab <command> --help` for installed command syntax. Exit code `4` means sign-in is
required. If setup or a runtime failure blocks the task, report the concrete error instead of
bypassing the OfficeLab workflow.

Finish active work before installing a newer CLI version with npm. The CLI has no self-update
command. After upgrading, reload `core` and the relevant operational Skills so guidance matches
the installed version.

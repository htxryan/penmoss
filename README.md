<p align="center">
  <a href="https://penmoss.app"><img src="site/public/favicon.svg" width="88" height="88" alt="Penmoss"></a>
</p>

<h1 align="center">Penmoss</h1>

<p align="center"><b>Your Git. Your Agents. Your Notes.</b></p>

<p align="center">
  <b>Free, open-source notes app for Mac and Android.</b> Markdown files in a private git repo you choose. Any agent can read and edit via MCP or CLI. No Penmoss server, no account, no subscription.
</p>

<p align="center">
  <a href="https://penmoss.app"><b>Website</b></a> ·
  <a href="https://penmoss.app/docs/">Docs</a> ·
  <a href="https://penmoss.app/#download">Download</a> ·
  <a href="https://penmoss.app/docs/releases/">Release Notes</a>
</p>

<p align="center">
  <a href="https://github.com/htxryan/penmoss/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/htxryan/penmoss?label=Release&color=2E5A3A"></a>
  <a href="https://github.com/htxryan/penmoss/releases"><img alt="Latest Alpha build" src="https://img.shields.io/github/v/release/htxryan/penmoss?include_prereleases&sort=date&label=Alpha&color=86AE5E"></a>
  <a href="https://github.com/htxryan/penmoss/actions/workflows/ci.yml?query=branch%3Amain"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/htxryan/penmoss/ci.yml?branch=main&label=CI"></a>
  <a href="https://penmoss.app"><img alt="penmoss.app status" src="https://img.shields.io/website?url=https%3A%2F%2Fpenmoss.app&label=penmoss.app&up_message=Up&down_message=Down"></a>
  <br>
  <img alt="Platforms: macOS, Android and browser" src="https://img.shields.io/badge/Platforms-macOS%20%7C%20Android%20%7C%20Browser-2E5A3A">
  <a href="https://github.com/htxryan/penmoss/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/htxryan/penmoss/total?label=Downloads&color=2E5A3A"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/github/license/htxryan/penmoss?label=License&color=2E5A3A"></a>
  <a href="https://github.com/sponsors/htxryan"><img alt="Sponsor" src="https://img.shields.io/badge/Sponsor-%E2%99%A5-86AE5E?logo=githubsponsors&logoColor=white"></a>
</p>

<p align="center">
  <a href="https://penmoss.app">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="site/public/img/hero-dark.webp">
      <img src="site/public/img/hero-light.webp" alt="Penmoss on the Mac: the sidebar, a note and its panel">
    </picture>
  </a>
</p>

## Features

- **[Write](https://penmoss.app/features#write):** a block editor that writes plain markdown.
- **[Capture](https://penmoss.app/features#capture):** get a thought down the moment you have it.
- **[Organize](https://penmoss.app/features#organize):** notebooks, folders, tags and views, kept your way.
- **[Find](https://penmoss.app/features#find):** search, links, backlinks and a graph of your notes.
- **[Work with Agents](https://penmoss.app/features#agents):** the AI agents you already use, working right in your notes.
- **[Own Your Notes](https://penmoss.app/features#own):** plain markdown files in a git repo you control.
- **[Use Everywhere](https://penmoss.app/features#everywhere):** Mac, Android and any browser, online or off.
- **[Customize](https://penmoss.app/features#customize):** themes, fonts, keyboard shortcuts and settings.

Every feature, each linked to its docs, is on [penmoss.app/features](https://penmoss.app/features#every-feature).

## Download

- **Mac** (macOS 12 or later): [Penmoss.dmg](https://github.com/htxryan/penmoss/releases/latest/download/Penmoss.dmg). [Install Guide for Mac](https://penmoss.app/docs/install/mac/).
- **Android** (Android 17 or later): [Penmoss.apk](https://github.com/htxryan/penmoss/releases/latest/download/Penmoss.apk). [Install Guide for Android](https://penmoss.app/docs/install/android/).

Every build from `main` is also published as an [Alpha build](https://github.com/htxryan/penmoss/releases); see [All Releases](https://github.com/htxryan/penmoss/releases) and the [Release Notes](https://penmoss.app/docs/releases/).

## Docs

How to use Penmoss is at **[penmoss.app/docs](https://penmoss.app/docs/)**: your first notebook, the editor, the apps, connecting an agent, your relay, and the CLI and MCP reference. The pages are written in [`site/src/content/docs/docs/`](site/src/content/docs/docs/), so a fix is a pull request away.

## Build from source

Prerequisites: Node 24 (see `.node-version`), [Task](https://taskfile.dev) 3, and pnpm through Corepack:

```sh
corepack enable pnpm   # the pnpm version is pinned by packageManager in package.json
task setup             # pnpm install
task dev               # the Mac app from this checkout
```

| Command              | What it does                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| `task check:changed` | Lint and format the changed files; typecheck and unit-test the changed packages; before each commit |
| `task check`         | Lint (ESLint + Prettier), typecheck and unit tests for every package; before pushing                |
| `task test -- core`  | One package's unit tests (`core`, `editor`, `git-notebook`, `model`, `cli`, `web`, `relay`)         |
| `task e2e`           | Playwright web suite on git notebooks; `task e2e -- smoke.spec.ts` for one spec                     |
| `task site:dev`      | penmoss.app and its docs, with live reload                                                          |
| `task --list`        | All commands, including the Mac and Android apps                                                    |

The Mac app is in [`docs/desktop.md`](docs/desktop.md), Android in [`docs/android.md`](docs/android.md), the CLI in [`docs/cli.md`](docs/cli.md), the relay in [`docs/relay.md`](docs/relay.md), and the site in [`site/README.md`](site/README.md).

```
apps/web/              React app (Vite), loaded by the Mac app
apps/desktop/          Mac app (Electron main process)
apps/android/          Android app (Kotlin, Compose)
apps/relay/            The relay: claude.ai to git notebooks over remote MCP (Cloudflare Worker)
packages/core/         Schema, markdown codec, IDs, periodic notes (pure functions)
packages/editor/       TipTap extensions
packages/git-notebook/ The git-notebook engine, local MCP server and transports
packages/model/        The notes' and workspace's Yjs documents, records, comments, local search index (platform-free)
packages/ui/           Shared React components and themes
packages/cli/          penmoss CLI
site/                  penmoss.app: the brochure and the user docs
```

How the code fits together is in [`docs/architecture.md`](docs/architecture.md), the decisions in [`docs/decisions.md`](docs/decisions.md), and how work is planned and checked in [`docs/development.md`](docs/development.md). The roadmap is the open [GitHub issues](https://github.com/htxryan/penmoss/issues). To contribute, read [CONTRIBUTING.md](CONTRIBUTING.md), the [Code of Conduct](CODE_OF_CONDUCT.md) and the [Security policy](SECURITY.md).

CI's tests run on GitHub's hosted runners; the performance budgets and the signed builds run on the maintainer's own Macs ([`docs/ci.md`](docs/ci.md)). A pull request from a fork runs the hosted jobs once a maintainer approves the run; see [CONTRIBUTING](CONTRIBUTING.md).

## Supporters

Penmoss is free, every feature of it, for everyone. These wonderful people keep it going on [GitHub Sponsors](https://github.com/sponsors/htxryan), each month (see [Pricing](https://penmoss.app/pricing)):

<!-- One line each, newest last: - [Name](https://github.com/login). Private sponsors are never listed. -->

- Your name here. 🌱

## License

[MIT](LICENSE), © 2026 Ryan Henderson.

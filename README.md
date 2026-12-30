# Maxwell Master

> **Not for everyday use.** Maxwell Master works on its own for hours to improve
> [Maxwell](https://github.com/Nyquest-ai/maxwell): it spends tokens from the accounts you
> connect and pushes branches to the Maxwell repository you choose. For daily work, use
> [Maxwell](https://github.com/Nyquest-ai/maxwell/releases/latest).

Maxwell Master is the edition of Maxwell that builds Maxwell. It finds what to improve
(coverage gaps, flaky tests, the plan, GitHub issues you approve), has one coding assistant
make each change on its own branch, tests it on Windows, Linux and macOS, has a second
assistant review it, merges it into Maxwell's `next` branch, writes the release notes and
prepares the next release. Stable Maxwell releases are published only after the
maintainer approves that exact version and commit.

- **How it works, the safety rules, and how to install and run it:** [docs/MASTER.md](docs/MASTER.md)
- **Downloads:** [Maxwell Master pre-releases](https://github.com/Nyquest-ai/maxwell-master/releases) (Windows, Linux, macOS)
- **This repository** is Maxwell plus Master's modules, kept up to date from
  [Nyquest-ai/maxwell](https://github.com/Nyquest-ai/maxwell). Everything below is
  Maxwell's own README.

---

<p align="center">
  <img src="branding/maxwell/maxwell-wordmark.svg" alt="Maxwell" width="300">
</p>

<p align="center">
  <b>Many AI assistants. One workspace.</b><br>
  Run Codex, Claude Code, Antigravity, Grok Build, OpenCode, any ACP coding agent, Nyquest and API models side by side.<br>
  Hand a conversation from one to the next, or have them work on it together.
</p>

<p align="center">
  <a href="https://github.com/Nyquest-ai/maxwell/releases/latest"><b>Download</b></a> for
  <a href="#windows">Windows</a>, <a href="#macos">macOS</a> and <a href="#linux">Linux</a> ·
  <a href="docs/GUIDE.md">User guide</a> ·
  <a href="docs/CHANGELOG.md">What's new</a> ·
  <a href="SECURITY.md">Security</a>
</p>

![Maxwell: the home screen, with conversations on the left and assistants on the right](docs/screenshots/home.png)

Maxwell 1.1.0 is a desktop app for **Windows** (x64), **macOS** (Apple silicon and Intel) and **Linux** (x64), free and open source under the Apache License 2.0.

- **It uses the assistants you already have:** the coding CLIs installed on your computer, API keys you add, and the websites you sign in to. Maxwell has no account or subscription of its own.
- **Your chats stay on your computer,** in a profile encrypted by Windows, the macOS keychain or your Linux desktop keyring. Maxwell sends nothing to its authors.
- **Each release is built, tested and published by GitHub Actions** from this repository, on Windows, macOS and Linux machines. Releases are not code-signed yet; see [Code signing](#code-signing).

## One conversation, any assistant

![A conversation where Claude plans and Codex continues the same chat](docs/screenshots/chat.png)

- **Switch assistants mid-conversation.** Ask Claude to plan, then click Codex to build it. The next assistant catches up on what it missed, and you can [preview exactly what it receives](docs/GUIDE.md#what-goes-with-a-handoff).
- **Run chats at the same time.** Each tab is its own chat with its own assistant, and replies keep coming in the background. Finished replies wait in the **Inbox**.
- **Stay in control of your files.** Each chat has an [access level](docs/GUIDE.md#agent-access): read only, project edits or full access. [Review and undo](docs/GUIDE.md#review-and-undo) every change an assistant makes, run your tests after each edit, or let it work on [its own git branch](docs/GUIDE.md#work-on-a-branch).
- **Compare answers.** Send one question to several assistants and read the replies side by side.

## Assistants that work together

![The swarm launcher with presets, a goal and the assistants taking part](docs/screenshots/swarm.png)

Type `/swarm` and a goal, or press **Ctrl + G**. Pick a preset and start:

| Preset | What happens |
|---|---|
| **Ask the room** | Up to three assistants answer independently, and a final report brings their answers together. |
| **Code on branches** | Each coding assistant works on its own git branch. Check, merge or discard each one from its card. |
| **Build + Review** | One assistant builds while the others review its changes, read only. |
| **Research** | The question is split into parts, and the chat's own assistant writes the final report. |

No project is needed, and Maxwell remembers your team. See [Projects and swarms](PROJECTS-AND-SWARMS.md).

## Find anything

![Ctrl+K search showing chats, actions and swarm presets](docs/screenshots/search.png)

**Ctrl + K** searches your chats, messages, pinned notes, project memory, actions, assistants, models and settings in one place. It finds prefixes and typos, so `spendng` still finds Spending. The sidebar keeps the everyday places in view. **More** holds the rest.

## Tools, plugins and websites

![The tool library listing built-in tools, plugins and web shortcuts](docs/screenshots/tools.png)

- **[Plugins & MCP](EXTENSIONS.md)**: connect MCP servers once and share their tools with every assistant, or start from seven starter servers such as Files, Git and GitHub. You review each tool call. A tool with its own page (MCP Apps) opens it in a sandboxed window.
- **ACP agents**: add up to three more coding agents that speak the Agent Client Protocol, from the ACP Registry or a program you have, in **Connections → Add an ACP agent**. They run with the chat's access and Maxwell's approval cards, like OpenCode.
- **Knowledge folders**: pick a folder of reference files for a project, and Codex, Claude Code and the API assistants search it on your PC and cite file and lines.
- **Your other chats, on request**: an assistant can ask to read another chat in the same project; nothing of it is sent until you allow it on a card.
- **Tool library** (**Ctrl + J**): over 400 tools, commands and shortcuts across all assistants, filtered by assistant and category.
- **[Browser](WEB-TOOLS.md)**: Google, ChatGPT, Claude and other sites in tabs, each in its own private session.
- **[Create](Google-Media.md)**: make images, video and music with Google's models from a chat.
- **[Open files](FILES.md)** (**Ctrl + O**): read PDFs, Word files and audiobooks, read scanned pages and pictures with offline OCR, and attach the parts you need.
- **Terminal**: the icon beside Send opens Codex, Claude Code, Antigravity, Grok Build or OpenCode in its own interactive terminal.
- **Console** (**Ctrl + `**): a shell in the chat's project folder (PowerShell on Windows, your login shell on macOS and Linux). Select output and add it to your message.
- **Web browser** (**Ctrl + K** → *Open web browser*): an address bar, back and forward, search and developer tools (**F12**), in a private session cleared when Maxwell closes.
- **Preview**: open your local dev server from a reply, attach a screenshot of it, and add its console errors to your message.
- **Voice input**: speak instead of typing, recognized on your computer by Windows dictation or, for English, by the offline Moonshine model (the engine on macOS and Linux).
- **Maths and diagrams**: formulas and Mermaid diagrams are drawn in replies.

## Make it yours

<p>
  <img src="docs/screenshots/themes.png" alt="The six themes: Midnight, Ivory, Obsidian, Garden, Parchment and Amethyst" width="49%">
  <img src="docs/screenshots/chat-light.png" alt="A conversation in the Ivory theme" width="49%">
</p>

Six themes, each with its own logo colour, which also shows on the window, the taskbar and the desktop shortcut. **Match Windows appearance** follows your system's light or dark mode.

## Also included

- **[Projects](PROJECTS-AND-SWARMS.md)** with a shared brief and project memory that every assistant reads.
- **[Maxwell Master](docs/MASTER.md)** (in development, not for everyday use): the edition that improves, tests, documents and releases Maxwell on its own, within budgets and rules, with stable releases approved by a maintainer.
- **[Each assistant's own files](docs/GUIDE.md#the-maxwell-folder)**: Claude Code's memory, rules, subagents and commands, Codex's memories, rules and prompts, and the instructions and settings of Antigravity, OpenCode and Grok Build, viewed and edited from the side panel.
- **[Usage and spending](docs/GUIDE.md#watching-usage)** meters for each assistant, with warnings before you run out.
- **[Telegram](docs/GUIDE.md#approve-from-telegram)** approvals and tasks from your phone.
- **[Scheduled tasks](docs/GUIDE.md#scheduled-tasks)** that run a prompt at set times.
- **[API connections](docs/GUIDE.md#connect-the-services)** for OpenAI, Claude, Grok, Gemini, Nyquest and local models, with each provider's own [tools](API-TOOLS.md): web search, Google Search, X Search, web fetch, code execution and pictures.
- **Every assistant's own features** inside Maxwell: plan mode, subagents, native review and forks, cloud tasks with their changes brought home, and pictures for all four coding assistants. See [platform parity](docs/PLATFORM-PARITY.md).
- **Import** chats from ChatGPT, Claude and Grok exports, Gemini activity from Google Takeout, and Codex, Claude Code and Grok Build sessions.
- **Updates within the hour**: an **Update** pill appears when a new release is out. On Windows one click installs it and reopens Maxwell where you left off; on macOS and Linux Maxwell downloads and checks the new package for you to install.

## Install

Download from [the latest release](https://github.com/Nyquest-ai/maxwell/releases/latest). Each file has a `.sha256` file beside it; check your download against it.

| System | Download | Needs |
|---|---|---|
| Windows x64 | `Maxwell-Setup-<version>-x64.exe` | |
| macOS, Apple silicon (M1 and later) | `Maxwell-<version>-mac-arm64.dmg` | |
| macOS, Intel | `Maxwell-<version>-mac-x64.dmg` | |
| Linux x64: Ubuntu, Debian | `maxwell_<version>_amd64.deb` | a desktop keyring (GNOME Keyring or KWallet) |
| Linux x64: other distributions | `Maxwell-<version>-linux-x64.tar.gz` | a desktop keyring |

Then, under **Connections**, sign in to the assistants you use. Maxwell lists the coding CLIs it finds on your computer and helps you install the others.

### Windows

1. Check the download: `Get-FileHash .\Maxwell-Setup-<version>-x64.exe` should match the `.sha256` file.
2. Run it. Windows SmartScreen may warn because releases are not signed yet. Choose **More info → Run anyway**.
3. Open **Maxwell** from Start.

To build from source, see [Windows setup](SETUP.md).

### macOS

1. Check the download in Terminal: `shasum -a 256 -c Maxwell-<version>-mac-arm64.dmg.sha256` (or `-mac-x64`).
2. Open the disk image and drag **Maxwell** to **Applications**.
3. Open Maxwell. The first time, macOS says it can't check Maxwell for malicious software, because it isn't notarized by Apple yet. Choose **Done**, then **System Settings → Privacy & Security → Open Anyway**.

Not sure which Mac you have? **Apple menu → About This Mac** shows **Chip: Apple M…** or **Processor: Intel**. If a release has no Apple silicon image, the Intel one runs there too, through Rosetta. See [Maxwell on macOS](MAC.md).

### Linux

1. Check the download: `sha256sum -c maxwell_<version>_amd64.deb.sha256`.
2. Install it: `sudo apt install ./maxwell_<version>_amd64.deb`, or unpack the `.tar.gz` anywhere and run `maxwell` from it.

See [Maxwell on Linux](LINUX.md) for the keyring, sign-in and updates.

### Uninstall

- **Windows:** **Settings → Apps → Installed apps → Maxwell → Uninstall**.
- **macOS:** drag Maxwell from Applications to the Trash.
- **Linux:** `sudo apt remove maxwell`, or delete the unpacked folder.

Your chats stay in your profile folder (see [Storage and privacy](#storage-and-privacy)) until you delete it.

## Documentation

| Guide | Covers |
|---|---|
| [User guide](docs/GUIDE.md) | Every feature, step by step |
| [What's new](docs/CHANGELOG.md) | Highlights of each release |
| [Windows setup](SETUP.md) | Building from source on Windows, optional tools and tests |
| [Maxwell on macOS](MAC.md) | Install, first start, sign-in and updates on a Mac; building and testing there |
| [Maxwell on Linux](LINUX.md) | Install, keyring, sign-in and updates on Linux; building and testing there |
| [Security](SECURITY.md) | How Maxwell protects your keys, files and chats, and how to report a problem |
| [Projects and swarms](PROJECTS-AND-SWARMS.md) | Shared projects, swarm presets and branches |
| [Plugins & MCP](EXTENSIONS.md) | MCP servers, tool sharing and review |
| [Files](FILES.md) · [Web tools](WEB-TOOLS.md) · [API tools](API-TOOLS.md) · [CLI tools](CLI-TOOLS.md) · [Google media](Google-Media.md) | Reference for each area |
| [Plan](PLAN.md) · [Platform parity](docs/PLATFORM-PARITY.md) | Roadmap, design decisions, and what each assistant's own platform offers |

## Storage and privacy

Your chats, settings and keys are stored on your computer in one encrypted profile file, `relay-v1.bin`, with three backups beside it:

| System | Profile folder | Encrypted with |
|---|---|---|
| Windows | `%APPDATA%\Maxwell` | your Windows account |
| macOS | `~/Library/Application Support/Maxwell` | a key in your login keychain |
| Linux | `~/.config/Maxwell` | your desktop keyring |

 Hosted assistants process what you send them on their own servers. See the [user guide](docs/GUIDE.md#storage-and-privacy) for details.

### Privacy statement

Maxwell sends no telemetry, analytics or crash reports to its authors. It transfers information to other networked systems only when you ask it to:

- Messages, attached files and pictures go to the provider you choose for that chat: a coding CLI (Codex, Claude Code, Antigravity, Grok Build, OpenCode) or an API service you connected. OpenCode sends them on to the model providers you signed in to there. Their privacy policies apply to what they receive.
- Services you set up yourself: usage and model lists from connected providers, Telegram approvals, Google Colab, scheduled tasks and websites you open in Maxwell.
- Installs you start: WinGet packages on Windows and optional tools, and ACP agents from the ACP Registry (the list from `cdn.agentclientprotocol.com`; a download is checked against the registry's SHA-256).
- Models you choose, each downloaded once and checked against a fixed SHA-256: the Moonshine voice model from Hugging Face, and a second OCR language from jsDelivr (`cdn.jsdelivr.net`).
- **One exception:** by default Maxwell asks GitHub (`api.github.com`) once at startup whether a newer release exists. That request carries no chat content, keys or account data. Turn it off in **Settings → Updates**.

## Build and test

Use [SETUP.md](SETUP.md) for a clean checkout on Windows, [MAC.md](MAC.md#build-from-source) on a Mac and [LINUX.md](LINUX.md) on Linux. Then:

```powershell
npm ci
npm run check        # static checks
npm test             # unit tests
npm run build        # dist\Maxwell\Maxwell.exe (on macOS and Linux: node tools/build-mac.cjs or tools/build-linux.cjs)
npm run smoke:all    # every packaged UI test; -- --filter swarm runs a subset
npm run verify       # all of the above plus release-file and coverage checks; required before a release
npm run screenshots  # regenerates the pictures in this README
```

The README pictures come from a demo profile, never from your own chats. When a change alters a screen shown here, run `npm run screenshots` and commit the new pictures with the change. Keep browser library licenses in `vendor`, the packaged runtime notices and the notices for any tools you install.

## Code signing

Maxwell's releases are **not code-signed yet**. Windows SmartScreen may warn when you run Setup, and macOS asks once before the first start (**Open Anyway**). The Mac app carries an ad hoc signature, which Apple silicon needs to run it, but it is not signed with an Apple Developer ID or notarized. Signing is being set up; the release workflow already has the steps for it.

Until then, this is how you can trust a download:

- **Every release is built by the [release workflow](.github/workflows/release.yml)** on GitHub-hosted Windows, macOS and Linux runners, from the tagged commit on `main`, after the full check and every UI test pass on each system. Nothing is built or uploaded by hand. You can see each run under [Actions](https://github.com/Nyquest-ai/maxwell/actions/workflows/release.yml).
- **Every file has a `.sha256` file** written by the same run. Check your download against it.
- **Maxwell checks its own updates** against the release's `.sha256` before installing, and Windows Setup checks the app it installs.
- **The app is locked down:** Maxwell refuses to start if its app files were changed, and ignores `NODE_OPTIONS` and `--inspect`.
- **It's all open source** under Apache-2.0, including the workflow, build scripts and installer, and every bundled component has an OSI-approved license ([NOTICE](NOTICE)).

Maxwell sends no telemetry; see the [privacy statement](#privacy-statement). Report security problems as described in [SECURITY.md](SECURITY.md). Maintainer: [Michael Simpson (@256kMagic)](https://github.com/256kMagic).

## License

Maxwell is open source under the [Apache License 2.0](LICENSE). Copyright 2026 Michael Simpson. The Maxwell logo and artwork in `branding/maxwell` are original work released under the same license; the wordmark uses Space Grotesk (SIL Open Font License 1.1) converted to outlines. Third-party libraries in `vendor` keep their own licenses; see [NOTICE](NOTICE).

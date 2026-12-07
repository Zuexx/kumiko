<div align="center">

# Kumiko

**A Git desktop client you can actually read**

Commit graph, line-by-line staging, conflict editing, drag-and-drop merges and PR review, all in one window.

![Version](https://img.shields.io/badge/version-0.1.0--beta.2-6f42c1)
![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-444)
![Tauri](https://img.shields.io/badge/Tauri-2-24c8db)
![React](https://img.shields.io/badge/React-19-61dafb)

[Download](../../releases/latest) · [Install](#install) · [Features](#features) · [Development](#development)

[繁體中文](README.md) · English

</div>

![Commit graph and commit details](docs/images/graph.png)

> Screenshots show the Traditional Chinese interface.

## Features

### Browse history
- **Commit graph**: one lane per branch, so merges are easy to follow. Click a branch to focus on its line (merged branches trace back to their merge point).
- **Large repositories**: the first 5,000 commits load immediately, more load as you scroll, or load the whole history at once.
- **History tools**: per-file history, line-by-line blame, and search across commit messages, hashes and authors.

### Edit code
- **Line-by-line staging**: click line numbers or drag in the diff view to stage, unstage or discard individual lines, including in new files.
- **Split and word diffs**: side-by-side comparison with changed words highlighted.
- **Stash**: save, apply and drop stashes, and see every file inside them.
- **File context menu**: open the file, reveal it in Explorer/Finder, copy its path, view its history, add it to `.gitignore`, or discard its changes.

### Branches and merges
- **Drag-and-drop merge**: drag one branch onto another and choose merge, rebase or fast-forward.
- **Conflict editor**: ours, theirs and result in three columns. Pick a side hunk by hunk, or edit the result by hand.
- **Branches and tags**: create, rename, delete and push. Right-click a commit to cherry-pick, revert or reset.
- **Undo**: merges, resets, branch deletions and more can be undone with one click.

### Stay in sync
- **GitHub and Azure DevOps**: sign in with multiple accounts, browse remote repositories and clone them directly.
- **Pull requests**: list, checks, file diffs, inline comments, approve and merge, without needing `gh` installed.
- **Auto-fetch**: fetches from remotes in the background, and the toolbar shows when the last fetch happened.

### Built for speed
- **Repository tabs**: keep several repositories open at once, with three tab-bar layouts.
- **Command palette**: `Ctrl+P` expands the search box into a command palette. Use `>` for actions, `@` for branches, `#` for commits and `/` for files. Recently used items come first.
- **Keyboard shortcuts**: fetch, pull, push, branch and stash all have shortcuts, and `Ctrl+/` lists them all.
- **Themes and settings**: four commit-graph themes, a choice of layout for each part of the interface, plus adjustable auto-fetch interval and clone location.
- **Interface language**: Traditional Chinese and English. Switch with the 🌐 button in the toolbar; it follows your system language by default.

![Command palette](docs/images/palette.png)

## Install

Download the file for your platform from [Releases](../../releases/latest):

| Platform | File |
| --- | --- |
| macOS (Apple silicon / Intel universal) | `Kumiko_<version>_universal.dmg` |
| Windows 10 / 11 | `Kumiko_<version>_x64-setup.exe` |

**Before you start:** install [Git](https://git-scm.com/downloads). On a Mac you can also run `xcode-select --install`.

**macOS**
1. Open the `.dmg` and drag Kumiko into Applications.
2. If macOS blocks the first launch, go to System Settings → Privacy & Security, find Kumiko and click "Open Anyway".

**Windows**
1. Run the `-setup.exe` (no administrator rights needed).
2. If "Windows protected your PC" appears, click "More info → Run anyway".

> These warnings appear because the installers are not yet code-signed.

### Keyboard shortcuts

| Action | Windows | macOS |
| --- | --- | --- |
| Command palette | `Ctrl+P` | `⌘P` |
| Search commits | `Ctrl+F` | `⌘F` |
| Fetch | `F5` | `F5` |
| Pull | `Ctrl+Shift+L` | `⇧⌘L` |
| Push | `Ctrl+Shift+P` | `⇧⌘P` |
| New branch | `Ctrl+B` | `⌘B` |
| Stash changes | `Ctrl+Shift+S` | `⇧⌘S` |
| Settings | `Ctrl+,` | `⌘,` |
| Shortcut list | `Ctrl+/` | `⌘/` |

## Development

### Requirements
- [Node.js](https://nodejs.org/) 22+ and [pnpm](https://pnpm.io/)
- [Rust](https://rustup.rs/) (stable)
- Git
- macOS: Xcode Command Line Tools. Windows: Microsoft C++ Build Tools and WebView2 (built into Windows 11).

### Run

```bash
pnpm install
pnpm tauri dev
```

### Commands

| Command | Purpose |
| --- | --- |
| `pnpm tauri dev` | Start in development mode (hot reload for the frontend) |
| `pnpm tauri build` | Build installers locally |
| `pnpm test` | Frontend unit tests (vitest) |
| `pnpm test:rust` | Backend tests (run against real repositories in temp directories) |
| `pnpm e2e [flow] [--no-build]` | End-to-end flows in the real app (Windows, tauri-driver + Edge WebDriver) |
| `pnpm release` | Publish a new version (see below) |

### Architecture

```
src/                 Frontend: React 19 + TypeScript
  RepoView.tsx       Screen and state for one repository
  components/        Commit graph, diff view, conflict editor, PRs, command palette…
  *.ts / *.test.ts   Pure logic pulled out of components, each with tests
src-tauri/src/       Backend: Rust
  commands.rs        Backend commands (reads via git2, writes via git CLI)
  *_tests.rs         Backend tests
e2e/                 End-to-end tests: run.ts runner, one flow per feature in flows/
design/              UI mockups (HTML)
scripts/release.ts   Release script
```

Reads (graph, diffs, status) go straight through [git2](https://github.com/rust-lang/git2-rs) for speed. Writes (commit, merge, push) go through the system `git`, so they behave exactly like the command line and use your own config and credentials.

### Release

```bash
git push origin main
pnpm release
```

`pnpm release` runs every test first. Then it bumps the version in `package.json` and `Cargo.toml` on a `release/vX` branch, opens a pull request to main, waits for CI to pass and merges it, then tags the merged commit and pushes the tag (main is branch-protected, so nothing pushes to it directly). Once the tag is pushed, GitHub Actions (`.github/workflows/release.yml`) builds the universal macOS `.dmg` and the Windows `-setup.exe` and attaches both to the same release.

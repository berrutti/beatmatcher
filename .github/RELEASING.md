# Releasing

Releases are fully automated. To ship a release, add one of these labels to a PR before merging:

| Label           | Example                               |
| --------------- | ------------------------------------- |
| `release:patch` | `0.1.8` -> `0.1.9` (bug fixes)        |
| `release:minor` | `0.1.8` -> `0.2.0` (new features)     |
| `release:major` | `0.1.8` -> `1.0.0` (breaking changes) |

If no release label is added, merging the PR does nothing extra.

## What happens when you merge

1. `auto-release` fires, bumps `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`, then pushes a `chore: release vX.Y.Z` commit plus a `vX.Y.Z` tag to main.
2. `build-and-release` fires from the main push. It builds the macOS `.dmg` and Windows `.exe` via Tauri and publishes them as a GitHub Release.
3. Take the release screenshots (below) and merge them. `pages.yml` deploys the site when they land on main.

## GitHub Pages deploy

`pages.yml` deploys `site/` on every push to main that changes something under it, and can be run by hand from the Actions tab. It runs from main rather than the tag because GitHub Pages environment protection rules require deployments to come from a branch ref. The download buttons read the latest release from the GitHub API, so a release on its own needs no deploy.

## Screenshots

After a release:

```bash
yarn screenshots --tracks ~/Music/beatmatcher-demo
```

`screenshot_fixtures` decodes the folder with the engine's own analysis, then the frontend runs in headless WebKit against a mock backend that serves those results, so nothing plays and no window opens. The stage loads four decks, sets the mix from the June 2026 screenshot, captures the performance and Edit views at 1440x900 into `site/shots/<version>/` and rebuilds `site/shots/history.js`.

- Files go to decks A, B, C and D in name order, and a fifth goes to the Edit view, so name them to pick the decks. Keep the folder unchanged between releases so the history compares like with like.
- `--library <folder>` fills the library panel with that folder's first 12 tracks, in the order the app lists them. A deck file copied out of it shows up once.
- Playwright is a one-time setup: `yarn add -D playwright && yarn playwright install webkit`.
- The first run compiles the engine in release, which takes a few minutes.

## Secrets required

- `RELEASE_PAT`: a fine-grained PAT with `Contents: write` for this repo. Needed so the bot commit and tag can bypass branch protection rules that require a PR.

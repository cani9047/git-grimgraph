# Grimgraph

See what Git will do before you do it.

Grimgraph is a free desktop Git client with two layouts over one engine. Use **Simple** if you like GitHub Desktop, or **Detailed** if you like Sourcetree. Switch at any time from the top right.

![The Simple layout, with the graph always beside your files](docs/simple.png)

![The Detailed layout, with a tab for each repository](docs/detailed.png)

## What it does

- Shows the commit graph beside your files in both layouts
- Shows the graph now and after for pull, merge, cherry-pick and revert, and the result of a rebase, and predicts conflicts
- Commits whole files or single lines, and discards single lines too
- Compares changes side by side, hides whitespace changes, and shows who last changed each line
- Undoes commits, merges, rebases, discards, stashes and deleted branches from the Activity page
- Finds lost commits and turns them back into a branch
- Stashes only the files you choose
- Rebases with keep, squash, reword and drop, and pauses for conflicts
- Signs in to GitHub and GitLab, lists your repositories to clone, and publishes new ones
- Opens each repository in its own tab in the Detailed layout
- Has eight themes that also change how the graph is drawn

It only force pushes when you ask for it after a rebase, and never over work that someone else pushed.

## Before you start

Install [Git](https://git-scm.com). Version 2.40 or newer is needed for every conflict prediction. Signing in is handled by Git, which also keeps the sign-in, so Grimgraph never sees your password. No usage data is collected.

The Windows installer is not code signed, so Windows may show a warning the first time. 

### On a Mac

Download the file ending in `mac-arm64.dmg` for Apple silicon (M1 or newer), or `mac-x64.dmg` for an Intel Mac, and drag Grimgraph to Applications. The app is not signed by Apple, so macOS blocks it the first time. Open System Settings, Privacy & Security, scroll down and choose Open Anyway. The Mac version is new and has had little testing.

## Run it from source

Needs Node.js 22 or newer.

```
npm install
npm start
```

| Command | What it does |
| --- | --- |
| `npm test` | Tests the Git engine on throwaway repositories |
| `npm run test:ui` | Drives the real app on throwaway repositories |
| `npm run release` | Tests, then updates the copy in `live`. A running copy offers the update by itself |
| `npm run dist` | Builds the installer into `dist` |

## Where things are

| Path | What is inside |
| --- | --- |
| `src/git.js` | The Git engine. It runs your installed Git and has no interface code |
| `src/hosts.js` | GitHub and GitLab: sign-in through Git, the list of repositories, publishing |
| `src/main.js` | The window, settings and the list of actions the page may call |
| `renderer/text.js` | The place to add a translation |
| `renderer/graph.js`, `nodes.js` | Graph lanes and the shapes each theme draws |
| `renderer/views.js`, `app.js` | The screens, and what each button does |

Undo information lives in `.git/grimgraph` inside each repository and expires after 30 days.

## License

MIT

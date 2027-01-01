# pi-roam-plugins

Personal collection of [Pi Roam](https://pi.dev) plugins.

## Structure

Each plugin lives in `plugins/<name>/` with its own `plugin.json`, `plugin.ts`, facets, and tests.
The root `package.json` declares `"chord": { "plugins": ["plugins/*"] }` so Pi Roam discovers every
plugin in this repository automatically.

## Plugins

- [Markdown](plugins/markdown/README.md) (`doug.markdown`): Markdown documents you and agents write together, in a
  live preview, with comment threads and a history of who changed what.
- [Tutor](plugins/tutor/README.md) (`doug.tutor`): guided lessons in a session: it probes what you already understand,
  maps the shortest path to your goal, and teaches one step at a time with graded checks.

## Install

```bash
pi-roam plugin install github:douglasvicentini/pi-roam-plugins
```

Or add `https://github.com/douglasvicentini/pi-roam-plugins` in Pi Roam under **Settings → Plugins → Add plugin**.

# pi-roam-plugins

Personal collection of [Pi Roam](https://pi.dev) plugins.

## Structure

Each plugin lives in `plugins/<name>/` with its own `plugin.json`, `plugin.ts`, facets, and tests.
The root `package.json` declares `"chord": { "plugins": ["plugins/*"] }` so Pi Roam discovers every
plugin in this repository automatically.

## Install

```bash
pi-roam plugin install github:douglasvicentini/pi-roam-plugins
```

Or add `https://github.com/douglasvicentini/pi-roam-plugins` in Pi Roam under **Settings → Plugins → Add plugin**.

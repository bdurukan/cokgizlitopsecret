# Install

This local edition is built from its source on your own computer. It needs Node.js 22 or later.

```bash
git clone <this repository> tradingagents
cd tradingagents
npm ci
npm run build
npm link            # puts `tradingagents` on your PATH
```

Or run it in place without linking: `node dist/cli/main.js`.

To build a single executable file instead (it needs Bun, which `npm ci` installs):

```bash
node node_modules/bun/install.js
npm run compile     # writes dist-bin/tradingagents
```

## Updates

This edition never checks for a newer release and never contacts a release server. To update it, pull the new version of its source and run `npm ci && npm run build` again. `tradingagents update` only says so.

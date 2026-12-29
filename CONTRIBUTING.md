# Contributing to HireOS

Thanks for helping improve HireOS!

## Prerequisites
- **Node.js ≥ 22** (uses built-in `node:sqlite`). See `.nvmrc`.
- `npm ci` to install dependencies.

## Development Workflow
```bash
npm run dev      # Watch mode with auto-restart
npm run build    # Bundle & minify public/app.js + public/styles.css into public/dist/
npm run check    # Syntax check across server, scripts, libs & frontend
npm run lint     # ESLint flat config (zero errors required)
npm test         # Unit + integration suites (node --test)
```

## Pull Request Guidelines
- Keep changes focused and add/update tests in `tests/unit.test.js` or `tests/api.test.js`.
- Run `npm run build && npm run check && npm run lint && npm test` before pushing.
- Never commit `.env`, SQLite `*.db` files, or personal CV data.
- For new API routes, also update [`lib/openapi.js`](lib/openapi.js).

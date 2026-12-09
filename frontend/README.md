# Spotlight frontend

React 19 + Vite + Tailwind CSS 4. This is the main Spotlight UI; it talks to the
FastAPI backend on `http://127.0.0.1:8001`.

```bash
npm ci
npm run dev      # http://localhost:5173
npm test         # vitest
npm run lint     # eslint
npm run build
```

Set `VITE_API_BASE` to point at a different backend. Design tokens (colours, type)
live in `src/index.css`; shared controls are in `src/components/ui.jsx`.

See the [project README](../README.md) for setup and the full feature list.

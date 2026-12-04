# Rumbo

Gestión de flota de Transportes Rumbo Austral.

```sh
npm run setup              # instala, crea la base y siembra
npm run dev                # API y frontend
npm run seed               # rehace la base desde cero
npm --prefix server run import-valuations -- data/valuations-2026-12.json  # avalúos por placa
npm run simulate           # simulador del GPS
npm test                   # tests
npm run lint               # TypeScript y oxlint
npm run check              # tests y lint, como la CI
npm run test:e2e           # Playwright (antes: npm ci --prefix e2e)
npm run build              # compila el frontend
npm start                  # producción en local
npm run deploy             # publica en el servidor
npm run prod-db            # trae la base de producción
npm run worktree -- <rama> # otra rama en ../rumbo-<rama>
```

<http://rumbo.localhost:5173> · `admin@rumbo.ec` / `rumbo2026`

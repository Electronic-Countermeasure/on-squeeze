@AGENTS.md

# On Squeeze — crypto, equities & macro dashboard

Local Next.js dashboard. Four tabs (Crypto, Mechanics, Stocks, Macro) plus a rule-based Daily Brief. API routes proxy free public endpoints through an in-memory TTL cache. Runs on localhost, single user, no auth.

## Setting it up for someone

Needs Node.js 20.9 or newer. Then `npm install` and `npm run dev`, and open http://localhost:3000. No keys are needed; `.env.local.example` lists the optional ones. On a Mac with Google Chrome, `bash scripts/make-app.sh` builds a Dock app. The check scripts (`node scripts/*.mts`) run TypeScript directly, which needs a much newer Node than the app; they were tested on Node 26.

## Before changing code

- **architecture.md** maps every route → source → widget, the caching, and which figures are modelled. Read it before touching an API route, source module or data flow, and update it when they change.
- **ui-ux.md** holds the theme system, palette and component patterns. Read it before any visual change; check day and night themes.

## Rules

- Every upstream call goes through `cached()` in `src/lib/http.ts`, server-side, with a TTL. Never call an external API from the browser and never bypass the cache: the upstreams are unauthenticated and rate-limited, and a ban takes down the whole dashboard.
- Reuse the existing helpers (`src/lib/http.ts`, `src/lib/format.ts`, `src/lib/useApi.ts`, `src/components/ui/Card.tsx`, `src/components/ui/Charts.tsx`) before writing new ones.
- Widgets fail soft: upstream down → `ErrorState` in the card, stale cached value when one exists. A dead feed must never blank the dashboard.

## Data honesty

- Modelled figures (liquidation heatmap, ETF flows, GEX — full list in architecture.md) say so in their info button and the page footer. Never present a model as measured data.
- Every widget ships with an `InfoButton` in plain English: what it shows, where the data comes from, whether it's modelled.
- Daily Brief lines appear only when their underlying feed actually loaded. No line may fire on missing or defaulted data.
- Keys live in `.env.local` (gitignored), never in code. The dashboard must keep working with zero keys.

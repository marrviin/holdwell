# project

2026-12-25 · whole-project Radix → Base UI migration of `packages/ui` (only component: button).

## Dependency swap

- Removed: `@radix-ui/react-slot` (the only radix dependency).
- Added: `@base-ui/react@^1.10.0`.
- `packages/ui/components.json`: `style` `new-york` → `base-nova`, so future `shadcn add` resolves Base UI variants (verified via `add dialog --dry-run`: no radix packages; before the flip it tried to add `radix-ui`).

## App-code sweep

- `packages/desktop` has one consumer (`App.tsx`); no `asChild` / radix call sites. No consumer edits needed.

## Verification

- `pnpm --filter @holdwell/ui typecheck` — pass.
- `pnpm --filter @holdwell/desktop typecheck` — pass.
- `pnpm --filter @holdwell/desktop build` — pass (renderer bundle OK).
- `pnpm typecheck` (all workspace) — FAILS in `packages/electron-kit/src/mcp-server.ts` (TS6133 unused import + TS2345 `never` param). **Pre-existing**, unrelated to this migration: electron-kit does not depend on `@holdwell/ui`, and the failure predates the changes (present at baseline).
- Leftover scan: no `@radix-ui` / `radix-ui` / `asChild` in `packages/ui/src`, `packages/desktop/src`, `package.json`, `pnpm-lock.yaml`.

## Flagged for the user (not fixed)

- Style is now `base-nova`: the closest official base style. Future components added via the CLI will carry nova's look (rounded-lg, tighter sizes) while the existing button keeps its new-york-v4 classes — slight visual inconsistency may appear as the component set grows. Alternatives: adopt base-nova button too, or pick another base style (`base-vega`, `base-lyra`, …).
- `pnpm peers check` warning surfaced during install — not triaged here.

## Wrappers remaining on Radix

0 (derived from disk: no radix imports remain in `packages/ui/src/components/`).

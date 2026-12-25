# button

2026-12-25 · golden reference (base-nova registry shape) + manual rewire, legacy style (new-york-v4 template) · verdict: migrated to the real `@base-ui/react/button` primitive, project's own classes preserved.

## Changed

- `packages/ui/src/components/button.tsx`
  - `import { Slot } from '@radix-ui/react-slot'` → `import { Button as ButtonPrimitive } from '@base-ui/react/button'`; wrapper now renders `<ButtonPrimitive data-slot="button" ...>` per the official base registry shape (hard rule: real primitive, not a hand-rolled useRender wrapper).
  - Removed the `asChild?: boolean` prop and the `Slot` switch. Base UI replaces it with the `render` prop: `<Button render={<a href="…" />} nativeButton={false}>…</Button>` for non-button elements.
  - cva variants kept VERBATIM (the project's new-york-v4 look is untouched — only the primitive underneath changed).
- `packages/ui/package.json` — removed `@radix-ui/react-slot`; added `@base-ui/react` `^1.10.0` (lockfile updated via pnpm).
- `packages/ui/components.json` — `style` flipped `new-york` → `base-nova` (schema requires a `<base>-<style>` enum value; a bare `base` field alongside a legacy style is rejected by the CLI). Visual side effect: future `shadcn add` delivers base-nova styled components, while the existing button keeps its own classes.

Leftover scan: `grep -rn "radix-ui\|@radix-ui\|asChild"` over `packages/ui/src` and `packages/desktop/src` — clean. Lockfile has no `@radix-ui` entries.

## Left alone

- Nothing. `button.tsx` was pristine stock (verified by diff against the registry new-york origin; only the import alias `@holdwell/ui/lib/utils` differed).
- `packages/desktop/src/renderer/src/App.tsx` — consumer uses plain `onClick` / `variant` props, no `asChild` call sites, so no consumer changes were needed.

## Behavior changes

- `asChild` prop no longer exists on `Button`. Any future call site doing `<Button asChild><a/></Button>` must become `<Button render={<a/>} nativeButton={false}>`. No current call sites affected.
- Base UI Button forwards props through its own primitive; `ButtonPrimitive.Props` replaces `React.ComponentProps<'button'>` (the primitive's props are a superset for this use).

## Verify by hand

- `pnpm dev`, click 切换主题 / Outline / Ghost — hover, focus (3px ring), disabled states visually unchanged.
- Dark-mode toggle: outline/ghost dark variants unchanged.

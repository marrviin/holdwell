// Memoised values outside a framework, for builders a framework calls on every render or reactive run (core/cartesian/context.ts): each cell
// keeps one value and hands back the same object until its inputs change, as React's `useMemo` does, so a published context keeps the
// identities its readers key effects on.

/** A `useMemo` cell: `compute` runs again only when a dep changes (`Object.is`, position by position). */
export function memoCell<T>(): (deps: readonly unknown[], compute: () => T) => T {
  let held: { readonly deps: readonly unknown[]; readonly value: T } | undefined;
  return (deps, compute) => {
    if (held !== undefined && held.deps.length === deps.length && held.deps.every((dep, i) => Object.is(dep, deps[i]))) {
      return held.value;
    }
    const value = compute();
    held = { deps, value };
    return value;
  };
}

/** Keeps the first value seen for a structural `key`, so identity only changes when content does. */
export function structuralCell<T>(): (value: T, key: string) => T {
  let held: { readonly key: string; readonly value: T } | undefined;
  return (value, key) => {
    if (held === undefined || held.key !== key) {
      held = { key, value };
    }
    return held.value;
  };
}

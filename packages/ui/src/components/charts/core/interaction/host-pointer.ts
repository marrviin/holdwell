// The pointer stream the charts' hover follows: `pointermove`, frame-aligned, in every browser and every frame.
//
// TanStack 1.5's DOM host can instead take raw input samples (`pointerEvent: "pointerrawupdate"`), and the kit asked for them on every
// chart for a 1.5–4 ms lower input-to-paint in Chromium. It is off: in a chart inside an iframe (the site's chart pages embed every preview
// in one), Chromium delivers the raw samples to the window but the host's focus never runs, so hover, the tooltip and the crosshair stay
// dead. Every kit listener that must run before the host's move handler, or stop it, goes through `hostPointerMove`, so re-enabling the
// raw stream later is this file alone, once it works framed.

/** The move event TanStack's host handles in `target`'s window, and so the one a kit listener that swallows or precedes the host's pointer
 * focus listens to. */
export const hostPointerMove = (_target: Node | Window): "pointermove" => "pointermove";

/** `definition` as the host gets it: unchanged, so the host follows `pointermove` (TanStack's default). */
export const withHostPointer = <T>(definition: T): T => definition;

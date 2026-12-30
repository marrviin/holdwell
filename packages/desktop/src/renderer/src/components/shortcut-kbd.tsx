import { Fragment } from "react";
import { Kbd, KbdGroup } from "@holdwell/ui/components/kbd";
import { acceleratorParts } from "../../../shared/shortcuts";

/**
 * Electron accelerator → 逐键 Kbd 展示：组合键拆成 KbdGroup，
 * 修饰键与主键各占一个 Kbd，中间以 "+" 连接（"CmdOrCtrl+N" → ⌘ + N）。
 */
export function ShortcutKbd({
  accelerator,
  className,
}: {
  accelerator: string;
  className?: string;
}) {
  const parts = acceleratorParts(accelerator);
  return (
    <KbdGroup className={className}>
      {parts.map((part, i) => (
        <Fragment key={`${part}-${i}`}>
          {i > 0 ? <span>+</span> : null}
          <Kbd>{part}</Kbd>
        </Fragment>
      ))}
    </KbdGroup>
  );
}

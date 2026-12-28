/**
 * 激活态宽度稳定的加粗文本：SidebarMenuButton 激活时 data-active:font-medium
 * 会让拉丁字符字形变宽（真加粗的字体度量），菜单行视觉上抖动。
 * 这里字重锁死 400，激活时改用 -webkit-text-stroke 描出更粗的字形——
 * 描边不改字距，宽度从构造上就不可能变化。
 */
export function StableBoldText({
  text,
  className,
  active = false,
}: {
  text: string;
  className?: string;
  active?: boolean;
}) {
  return (
    <span
      className={`min-w-0 truncate font-normal ${
        active ? "[-webkit-text-stroke-width:0.4px]" : ""
      } ${className ?? ""}`}
    >
      {text}
    </span>
  );
}

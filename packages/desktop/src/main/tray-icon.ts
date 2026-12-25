/**
 * 托盘图标：黑色 "H" 字形（HoldWell），与 macOS template image 规格一致（纯黑 + alpha）。
 * 以 base64 内嵌而非 resources 文件——体积极小（<300B），且免去 dev/打包两套资源路径问题。
 * 16px 为 1x，32px 为 2x（retina）。
 */
const I16 =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAIUlEQVR42mNgGGzgPxSTKz9qAJICQpj2BozGAgUG0B8AABehO8UY7JW8AAAAAElFTkSuQmCC";
const I32 =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAN0lEQVR42u3TMQoAMAgEQf//6dgHUgVEcRauFKYxQnp3rlXfAwAAAPQD/A5gPsAXAAAA7ANoRwmLYu8RnCqfOAAAAABJRU5ErkJggg==";

export const trayIcon16Base64 = I16;
export const trayIcon32Base64 = I32;

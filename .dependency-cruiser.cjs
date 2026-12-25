/**
 * 依赖边界规则（配合根目录 `pnpm validate` 使用）
 *
 * 目标：让"位置"承载语义 ——
 *   packages/ui          纯展示，业务无关，不碰 electron
 *   packages/desktop     唯一的业务代码聚集地
 *   packages/shared      （未来）纯 TS 逻辑，无 react / electron
 *   packages/electron-kit（未来）主进程 / preload 通用设施
 */
module.exports = {
  forbidden: [
    {
      name: 'ui-no-electron',
      comment: 'ui 包是纯展示组件，禁止依赖 electron',
      severity: 'error',
      from: { path: '^packages/ui' },
      to: { path: 'node_modules/electron' },
    },
    {
      name: 'ui-no-desktop',
      comment: 'ui 包禁止反向依赖业务应用',
      severity: 'error',
      from: { path: '^packages/ui' },
      to: { path: '^packages/desktop' },
    },
    {
      name: 'packages-no-desktop',
      comment: '通用包（ui / shared / electron-kit）禁止依赖业务应用，依赖方向只能 desktop -> 通用包',
      severity: 'error',
      from: { path: '^packages/(?!desktop(/|$))' },
      to: { path: '^packages/desktop' },
    },
    {
      name: 'renderer-no-direct-electron',
      comment: 'renderer 禁止直接 import electron，只能通过 preload 暴露的 bridge（window.*）访问',
      severity: 'error',
      from: { path: '^packages/desktop/src/renderer' },
      to: { path: 'node_modules/electron' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
  },
}

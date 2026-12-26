import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import SettingsApp from './app'
import '../assets/main.css'

// macOS 红绿灯安全区（--mac-safe）生效开关，需在渲染前设置
if (navigator.userAgent.includes('Mac')) {
  document.documentElement.classList.add('mac')
}
// 设置窗口基调（灰底白卡，对齐 WorkBuddy 设置页，见 main.css 的 html.settings 规则）
document.documentElement.classList.add('settings')
// 首帧前应用主题明暗，避免错误主题闪烁；后续变化由 useAppearance 订阅同步
if (window.holdwell?.appearanceInitial().effective === 'dark') {
  document.documentElement.classList.add('dark')
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SettingsApp />
  </StrictMode>
)

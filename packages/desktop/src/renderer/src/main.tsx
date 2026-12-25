import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import App from './app'
import './assets/main.css'

// macOS 红绿灯安全区（--mac-safe）生效开关，需在渲染前设置
if (navigator.userAgent.includes('Mac')) {
  document.documentElement.classList.add('mac')
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)

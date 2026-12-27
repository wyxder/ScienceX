import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/tokens.css';
import './styles/global.css';
import './styles/chat-redesign.css';

/* 部署更新后旧资源 404 时自动刷新一次，避免用户停留在"动态导入失败"白屏 */
const PRELOAD_RELOAD_KEY = 'sx:preload-reload-at';
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  try {
    const lastReloadAt = Number(sessionStorage.getItem(PRELOAD_RELOAD_KEY) || 0);
    if (Date.now() - lastReloadAt > 10000) {
      sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(Date.now()));
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

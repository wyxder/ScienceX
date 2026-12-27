/* 路由：懒加载 + 登录守卫（页面结构与 PRD §2.0 信息架构一一对应） */
import { lazy, Suspense, type ComponentType } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from '../stores/auth';
import { PageLoading } from '../components/ui';

import AppLayout from '../layouts/AppLayout';

const CHUNK_RELOAD_KEY = 'sx:chunk-reload-at';

/**
 * 懒加载带一次自动恢复：部署新版本后浏览器仍持有旧 index.html 时，
 * 旧 chunk 文件名会 404；此时清理缓存并整页刷新加载最新构建（10 秒内最多一次，避免死循环）。
 */
function lazyWithRetry<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      const module = await factory();
      try { sessionStorage.removeItem(CHUNK_RELOAD_KEY); } catch { /* ignore */ }
      return module;
    } catch (error) {
      let lastReloadAt = 0;
      try { lastReloadAt = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0); } catch { /* ignore */ }
      if (Date.now() - lastReloadAt > 10000) {
        try { sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now())); } catch { /* ignore */ }
        window.location.reload();
        return new Promise<{ default: T }>(() => {});
      }
      throw error;
    }
  });
}

const Landing = lazyWithRetry(() => import('../pages/Landing'));
const Login = lazyWithRetry(() => import('../pages/Login'));
const Chat = lazyWithRetry(() => import('../pages/Chat'));
const Topic = lazyWithRetry(() => import('../pages/Topic'));
const Reader = lazyWithRetry(() => import('../pages/Reader'));
const Experiment = lazyWithRetry(() => import('../pages/Experiment'));
const Analysis = lazyWithRetry(() => import('../pages/Analysis'));
const Writing = lazyWithRetry(() => import('../pages/Writing'));
const Submission = lazyWithRetry(() => import('../pages/Submission'));
const Meeting = lazyWithRetry(() => import('../pages/Meeting'));
const Review = lazyWithRetry(() => import('../pages/Review'));
const Reproduce = lazyWithRetry(() => import('../pages/Reproduce'));
const Quality = lazyWithRetry(() => import('../pages/Quality'));
const Projects = lazyWithRetry(() => import('../pages/Projects'));
const Account = lazyWithRetry(() => import('../pages/Account'));

function Guard({ children }: { children: JSX.Element }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoading />;
  if (!user) {
    const redirect = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?redirect=${redirect}`} replace />;
  }
  return children;
}

export default function Router() {
  return (
    <HashRouter>
      {/* 错误边界统一由 App.tsx 的 ui.ErrorBoundary 提供，避免两套兜底行为不一致 */}
      <Suspense fallback={<PageLoading />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/landing" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          <Route element={<Guard><AppLayout /></Guard>}>
            <Route path="/chat" element={<Chat />} />
            <Route path="/tools/topic" element={<Topic />} />
            <Route path="/tools/reader" element={<Reader />} />
            <Route path="/tools/experiment" element={<Experiment />} />
            <Route path="/tools/analysis" element={<Analysis />} />
            <Route path="/tools/writing" element={<Writing />} />
            <Route path="/tools/submission" element={<Submission />} />
            <Route path="/features/meeting" element={<Meeting />} />
            <Route path="/features/review" element={<Review />} />
            <Route path="/features/reproduce" element={<Reproduce />} />
            <Route path="/quality" element={<Quality />} />
            <Route path="/projects" element={<Projects />} />
            <Route path="/account" element={<Account />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </HashRouter>
  );
}

import { useEffect, useRef, useState } from 'react';

export interface UseRsiPollingOptions<T> {
  fetcher: () => Promise<T>;
  enabled: boolean;
  /** 判定终态：返回 true 后停止轮询 */
  isTerminal: (value: T) => boolean;
  onTerminal?: (value: T) => void;
  intervalMs?: number;
}

/**
 * 影子回归轮询：仅在 enabled 时每 intervalMs 拉取一次；
 * 命中终态、组件卸载、页面隐藏（暂停）后不再发起新请求。
 */
export function useRsiPolling<T>({ fetcher, enabled, isTerminal, onTerminal, intervalMs = 1500 }: UseRsiPollingOptions<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fetcherRef = useRef(fetcher);
  const terminalRef = useRef(isTerminal);
  const onTerminalRef = useRef(onTerminal);
  fetcherRef.current = fetcher;
  terminalRef.current = isTerminal;
  onTerminalRef.current = onTerminal;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: number | undefined;
    let stopped = false;

    const tick = async () => {
      if (cancelled || stopped) return;
      try {
        const next = await fetcherRef.current();
        if (cancelled || stopped) return;
        setData(next);
        setError(null);
        if (terminalRef.current(next)) {
          stopped = true;
          onTerminalRef.current?.(next);
          return;
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '轮询失败');
        }
      }
      if (!cancelled && !stopped) timer = window.setTimeout(tick, intervalMs);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !stopped) {
        if (timer) window.clearTimeout(timer);
        tick();
      }
    };

    tick();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, intervalMs]);

  return { data, error };
}
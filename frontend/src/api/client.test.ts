/**
 * API 客户端回归：SSE 分帧、幂等 GET 去重、超时与退避重试。
 * 这些是页面假死/重复请求的高风险路径，用单元测试固化行为。
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import { api, ApiError, readSSE } from './client';

function sseStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
      controller.close();
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('readSSE', () => {
  it('支持 CRLF 分帧，并保留 data 正文的第二个前导空格', async () => {
    const deltas: string[] = [];
    await readSSE(
      sseStream(['event: delta\r\ndata:  hello\r\n\r\n']),
      { onDelta: (text) => deltas.push(text) },
      'test-crlf'
    );
    expect(deltas).toEqual([' hello']);
  });

  it('兼容跨 chunk 分片与结尾无空行的最后一个事件', async () => {
    const events: string[] = [];
    await readSSE(
      sseStream(['event: delta\ndata: {"text":"你', '好"}\n\n', 'event: delta\ndata: {"text":"！"}']),
      { onDelta: (text) => events.push(text) },
      'test-split'
    );
    expect(events).toEqual(['你好', '！']);
  });
});

describe('api', () => {
  it('幂等 GET 并发去重：同一 URL 只发起一次请求', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return new Response(JSON.stringify({ code: 0, data: { ok: true } }), { status: 200 });
    }));
    const [first, second] = await Promise.all([api('/same'), api('/same')]);
    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: true });
    expect(calls).toBe(1);
  });

  it('GET 遇到 5xx 自动重试一次后成功', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls += 1;
      if (calls === 1) return new Response('upstream down', { status: 503 });
      return new Response(JSON.stringify({ code: 0, data: { recovered: true } }), { status: 200 });
    }));
    const result = await api<{ recovered: boolean }>('/retry');
    expect(calls).toBe(2);
    expect(result.recovered).toBe(true);
  });

  it('请求超时返回可识别的 ApiError(50004)', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    })));
    await expect(api('/slow', { timeoutMs: 10, retries: 0 })).rejects.toMatchObject({ code: 50004 });
    await expect(api('/slow', { timeoutMs: 10, retries: 0 })).rejects.toBeInstanceOf(ApiError);
  });
});
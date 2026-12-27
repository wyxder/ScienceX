import { describe, expect, it } from 'vitest';
import { formatOutlineLine } from './TaskRunner';

describe('formatOutlineLine', () => {
  it('结构化大纲（page/title/note）渲染为可读字符串，而不是对象子节点', () => {
    expect(formatOutlineLine({ page: 1, title: '封面', note: '题目 · 汇报人 · 日期' }, 0))
      .toBe('P1 · 封面 · 题目 · 汇报人 · 日期');
  });

  it('兼容旧任务返回的字符串数组大纲', () => {
    expect(formatOutlineLine('上周工作回顾', 1)).toBe('上周工作回顾');
  });

  it('缺字段时仍有兜底文案', () => {
    expect(formatOutlineLine({ page: 3 }, 2)).toBe('P3 · 未命名');
  });
});
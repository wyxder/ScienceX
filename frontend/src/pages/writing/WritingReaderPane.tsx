/* 写作页左侧文献阅读窗口：复用文献阅读的阅读 / 原文档 / 导入 / 全文检索 / 批注交互 */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import DocViewer, { detectKind, type ParseMeta } from '../../components/DocViewer';
import Icon from '../../components/Icon';
import { Confirm, useToast } from '../../components/ui';
import ImmersiveReader from '../reader/ImmersiveReader';
import ReaderImportModal, { type ReaderImportPayload } from '../reader/ReaderImportModal';
import { readAsBase64 } from '../reader/readerShared';

interface WritingReaderPaneProps {
  isMobile: boolean;
  onDocChange?: (doc: any | null) => void;
  /** 左侧窗口占写作页宽度百分比，由父级拖拽分隔条控制 */
  widthPercent?: number;
}

export default function WritingReaderPane({ isMobile, onDocChange, widthPercent = 38 }: WritingReaderPaneProps) {
  const toast = useToast();
  const [docs, setDocs] = useState<any[] | null>(null);
  const [docId, setDocId] = useState<string | null>(null);
  const [doc, setDoc] = useState<any>(null);
  const [leftMode, setLeftMode] = useState<'read' | 'file'>('read');
  const [fileMap, setFileMap] = useState<Record<string, { url: string; name: string }>>({});
  const [derivedSource, setDerivedSource] = useState<{ url: string; name: string } | null>(null);
  const [query, setQuery] = useState('');
  const [matchIdx, setMatchIdx] = useState(0);
  const [matchesCount, setMatchesCount] = useState(0);
  const [notesOpen, setNotesOpen] = useState(false);
  const [highlightsCount, setHighlightsCount] = useState(0);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  const loadDoc = useCallback(async (id: string) => {
    setDocId(id);
    setDoc(null);
    try {
      const full = await api(`/documents/${id}`);
      setDoc(full);
      onDocChange?.(full);
    } catch (error: any) {
      toast(error?.message || '文献加载失败', 'err');
    }
  }, [toast, onDocChange]);

  useEffect(() => {
    (async () => {
      try {
        const r = await api<{ items: any[] }>('/documents');
        setDocs(r.items);
        if (r.items.length) await loadDoc(r.items[0].id);
      } catch (error: any) {
        toast(error?.message || '文献列表加载失败', 'err');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* 无真实源文件时，由结构化解析结果生成 Markdown 预览 */
  useEffect(() => {
    if (!doc) {
      setDerivedSource(null);
      return;
    }
    const sections = Array.isArray(doc.structured?.sections) ? doc.structured.sections : [];
    let md = '';
    if (sections.length) {
      const header = [doc.authors, doc.venue, doc.year].filter(Boolean).join(' · ');
      md = [
        `# ${doc.title}`,
        header,
        ...sections.flatMap((section: any) => [`## ${section.title}`, ...(Array.isArray(section.paragraphs) ? section.paragraphs : []), '']),
      ].join('\n\n');
    } else if (doc.abstract) {
      md = [`# ${doc.title}`, doc.abstract].filter(Boolean).join('\n\n');
    }
    if (!md) {
      setDerivedSource(null);
      return;
    }
    const baseName = (doc.file_name || `${doc.title || 'document'}.md`).replace(/\.(pdf|docx?|caj)$/i, '.md');
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    setDerivedSource({ url, name: baseName.endsWith('.md') ? baseName : `${baseName}.md` });
    return () => URL.revokeObjectURL(url);
  }, [doc]);

  const handleImport = async ({ file, name }: ReaderImportPayload): Promise<string | null> => {
    const isUrl = /^https?:\/\//i.test(name);
    const body: any = { project_id: 'p1' };
    if (isUrl) body.url = name;
    else body.file_name = name;
    try {
      if (file) {
        if (detectKind(file.name) === 'markdown' || detectKind(file.name) === 'txt') {
          body.content = await file.text();
        } else {
          body.file_content = await readAsBase64(file);
        }
      }
      const result = await api<{ doc_id: string; parse_meta?: ParseMeta }>('/documents/upload', { method: 'POST', body });
      if (file) {
        setFileMap((map) => ({ ...map, [result.doc_id]: { url: URL.createObjectURL(file), name: file.name } }));
      }
      const refreshed = await api<{ items: any[] }>('/documents');
      setDocs(refreshed.items);
      await loadDoc(result.doc_id);
      setUploadOpen(false);
      toast('文献已导入，已同步到左侧阅读窗口', 'ok');
      return null;
    } catch (error: any) {
      return error?.message || '文献导入失败，请重试';
    }
  };

  const performRemoveDoc = async (target: any) => {
    try {
      await api(`/documents/${target.id}`, { method: 'DELETE' });
      const refreshed = await api<{ items: any[] }>('/documents');
      setDocs(refreshed.items);
      if (docId === target.id) {
        if (refreshed.items.length) await loadDoc(refreshed.items[0].id);
        else {
          setDocId(null);
          setDoc(null);
          onDocChange?.(null);
        }
      }
      toast(`已删除《${target.title}》`, 'ok');
    } catch (error: any) {
      toast(error?.message || '删除文献失败', 'err');
    } finally {
      setPendingDelete(null);
    }
  };

  const removeDoc = (target: any, event: React.MouseEvent) => {
    event.stopPropagation();
    setPendingDelete(target);
  };

  const translateText = async (text: string, direction: 'en2zh' | 'zh2en') => {
    if (!docId) throw new Error('当前未选择文献');
    return api<{ translated: string; glossary?: any[]; mode?: string }>(`/documents/${docId}/translate`, {
      method: 'POST',
      body: { text, direction },
    });
  };

  const handleParaTranslate = (text: string) => {
    navigator.clipboard?.writeText(text).catch(() => undefined);
    toast('段落已复制，可粘贴到右侧写作工具箱中进行翻译 / 润色 / 查重 / 降重', 'info');
  };

  const fileLabel = (doc?.file_name && /\.md$/i.test(doc.file_name))
    ? doc.file_name
    : (derivedSource?.name || doc?.file_name || 'document.md');

  return (
    <section
      style={{
        flex: isMobile ? 'none' : `0 0 ${widthPercent}%`,
        minWidth: isMobile ? 0 : 300,
        maxWidth: isMobile ? undefined : '52%',
        marginLeft: isMobile ? 0 : 8,
        width: isMobile ? '100%' : undefined,
        display: 'flex',
        flexDirection: 'column',
        maxHeight: isMobile ? 'none' : '100%',
        minHeight: 0,
      }}
    >
      <div className="card" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: isMobile ? 480 : 0 }}>
        <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--line)', background: 'var(--bg-deep)' }}>
          <div className="row-between items-center g-2">
            <div style={{ minWidth: 0 }}>
              <div
                className="fw-bold"
                style={{ fontSize: 13, lineHeight: 1.35, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
                title={doc?.title || '文献阅读'}
              >
                {doc?.title || '文献阅读'}
              </div>
              <div className="text-xs text-muted" style={{ marginTop: 2 }}>
                {[doc?.venue, doc?.year].filter(Boolean).join(' · ') || '写作同步阅读窗口'}
              </div>
            </div>
            <select
              className="select"
              style={{ width: 118, fontSize: 11.5, padding: '3px 6px', flex: 'none' }}
              value={docId || ''}
              onChange={(e) => loadDoc(e.target.value)}
              disabled={!docs?.length}
              title="切换文献"
            >
              {(docs || []).map((item) => <option key={item.id} value={item.id}>{item.title.slice(0, 18)}</option>)}
            </select>
          </div>

          <div className="row g-1 mt-2 wrap" style={{ alignItems: 'center' }}>
            <div className="row" style={{ border: '1px solid var(--line)', borderRadius: 7, overflow: 'hidden', background: '#ffffff' }}>
              <button
                className="tag"
                style={{ cursor: 'pointer', border: 'none', borderRadius: 0, padding: '4px 8px', background: leftMode === 'read' ? 'var(--brand-soft)' : 'transparent', color: leftMode === 'read' ? 'var(--brand-deep)' : 'var(--muted)', fontWeight: leftMode === 'read' ? 700 : 500 }}
                onClick={() => setLeftMode('read')}
              >
                <Icon name="book" size={11} /> 阅读
              </button>
              <button
                className="tag"
                style={{ cursor: 'pointer', border: 'none', borderRadius: 0, padding: '4px 8px', background: leftMode === 'file' ? 'var(--brand-soft)' : 'transparent', color: leftMode === 'file' ? 'var(--brand-deep)' : 'var(--muted)', fontWeight: leftMode === 'file' ? 700 : 500 }}
                onClick={() => setLeftMode('file')}
              >
                <Icon name="file" size={11} /> 原文档
              </button>
            </div>
            <button className="tag tag-amber" style={{ cursor: 'pointer', border: 'none', padding: '4px 8px', fontWeight: 600 }} onClick={() => setUploadOpen(true)} title="导入文献">
              <Icon name="upload" size={11} /> 文献导入
            </button>
          </div>

          <div className="row g-1 mt-2" style={{ alignItems: 'center' }}>
            <div className="row g-1 grow" style={{ alignItems: 'center', background: '#ffffff', border: '1px solid var(--line)', borderRadius: 6, padding: '1px 6px', minWidth: 0 }}>
              <Icon name="search" size={12} className="text-muted" />
              <input
                className="input"
                style={{ width: 90, fontSize: 11.5, padding: '2px 4px', border: 'none', background: 'transparent', boxShadow: 'none' }}
                value={query}
                onChange={(e) => { setQuery(e.target.value); setMatchIdx(0); }}
                placeholder="全文检索…"
              />
              {query && (
                <span className="row g-1" style={{ alignItems: 'center', whiteSpace: 'nowrap' }}>
                  <span className="text-xs text-muted" style={{ fontSize: 10.5 }}>{matchesCount ? `${matchIdx + 1}/${matchesCount}` : '0 处'}</span>
                  <button className="btn btn-ghost btn-icon" style={{ width: 18, height: 18, padding: 0 }} disabled={!matchesCount}
                    onClick={() => setMatchIdx((index) => matchesCount ? (index - 1 + matchesCount) % matchesCount : 0)} title="上一处匹配">
                    <Icon name="chevronDown" size={10} style={{ transform: 'rotate(180deg)' }} />
                  </button>
                  <button className="btn btn-ghost btn-icon" style={{ width: 18, height: 18, padding: 0 }} disabled={!matchesCount}
                    onClick={() => setMatchIdx((index) => matchesCount ? (index + 1) % matchesCount : 0)} title="下一处匹配">
                    <Icon name="chevronDown" size={10} />
                  </button>
                </span>
              )}
            </div>
            <button
              className={`tag ${notesOpen ? 'tag-amber' : 'tag-gray'}`}
              style={{ cursor: 'pointer', border: 'none', padding: '4px 8px', flex: 'none' }}
              onClick={() => setNotesOpen((value) => !value)}
              title="高亮与批注管理"
            >
              <Icon name="pen" size={11} /> 批注 {highlightsCount > 0 && `(${highlightsCount})`}
            </button>
          </div>
        </div>

        <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {loading ? (
            <div className="empty"><div className="skel" style={{ width: '80%', height: 200 }} /></div>
          ) : !doc ? (
            <div className="empty">
              <div className="empty-ic"><Icon name="book" size={30} /></div>
              <div className="text-small">尚未选择文献<br />点击「文献导入」导入 PDF / Word / Markdown / CAJ</div>
              <button className="btn btn-primary btn-sm mt-2" onClick={() => setUploadOpen(true)}><Icon name="upload" size={13} /> 文献导入</button>
            </div>
          ) : leftMode === 'read' ? (
            <ImmersiveReader
              doc={doc}
              activeKey={null}
              onTranslate={handleParaTranslate}
              translateText={translateText}
              query={query}
              setQuery={setQuery}
              matchIdx={matchIdx}
              matchesCount={matchesCount}
              onMatchesCountChange={setMatchesCount}
              notesOpen={notesOpen}
              setNotesOpen={setNotesOpen}
              onHighlightsCountChange={setHighlightsCount}
            />
          ) : (fileMap[doc.id] || derivedSource) ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', padding: 10, minHeight: 0 }}>
              <DocViewer
                url={(fileMap[doc.id] || derivedSource)!.url}
                name={(fileMap[doc.id] || derivedSource)!.name}
                parseMeta={doc.parse_meta}
                onBackToRead={() => setLeftMode('read')}
              />
            </div>
          ) : (
            <div className="empty">
              <div className="empty-ic"><Icon name="upload" size={30} /></div>
              <div className="text-small">该文献暂无可预览的原始文件</div>
            </div>
          )}
        </div>

        <div className="row-between text-xs text-muted" style={{ padding: '6px 10px', borderTop: '1px solid var(--line)', background: '#ffffff' }}>
          <span className="row g-1" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            <Icon name="file" size={11} /> Markdown · {fileLabel}
          </span>
          <span style={{ flex: 'none' }}>{doc?.structured?.sections?.length || 0} 节</span>
        </div>
      </div>

      {uploadOpen && (
        <ReaderImportModal
          isMobile={isMobile}
          docs={docs}
          docId={docId}
          onClose={() => setUploadOpen(false)}
          onSelectDoc={(id) => { loadDoc(id); setUploadOpen(false); }}
          onRemoveDoc={removeDoc}
          onImport={handleImport}
        />
      )}

      <Confirm
        open={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => { if (pendingDelete) performRemoveDoc(pendingDelete); }}
        title="删除文献"
        text={`确定要从课题文献库删除《${pendingDelete?.title || ''}》吗？删除后不可恢复。`}
        danger
      />
    </section>
  );
}
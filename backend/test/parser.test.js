const test = require('node:test');
const assert = require('node:assert/strict');
const parser = require('../src/lib/parser');
const rag = require('../src/ai/rag');
const documentAnalysis = require('../src/ai/documentAnalysis');

/** 带真实文本层的单页 PDF 夹具（由 PyMuPDF 生成，避免测试依赖 Python 环境） */
const TEXT_PDF_BASE64 =
  'JVBERi0xLjcKJcK1wrYKJSBXcml0dGVuIGJ5IE11UERGIDEuMjguMgoKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFnZXMg'
  +   'MiAwIFIvSW5mbzw8L1Byb2R1Y2VyKE11UERGIDEuMjguMik+Pj4+CmVuZG9iagoKMiAwIG9iago8PC9UeXBlL1BhZ2VzL0Nv'
  +   'dW50IDEvS2lkc1s0IDAgUl0+PgplbmRvYmoKCjMgMCBvYmoKPDwvRm9udDw8L2hlbHYgNSAwIFI+Pj4+CmVuZG9iagoKNCAw'
  +   'IG9iago8PC9UeXBlL1BhZ2UvTWVkaWFCb3hbMCAwIDU5NSA4NDJdL1JvdGF0ZSAwL1Jlc291cmNlcyAzIDAgUi9QYXJlbnQg'
  +   'MiAwIFIvQ29udGVudHNbNiAwIFJdPj4KZW5kb2JqCgo1IDAgb2JqCjw8L1R5cGUvRm9udC9TdWJ0eXBlL1R5cGUxL0Jhc2VG'
  +   'b250L0hlbHZldGljYS9FbmNvZGluZy9XaW5BbnNpRW5jb2Rpbmc+PgplbmRvYmoKCjYgMCBvYmoKPDwvTGVuZ3RoIDEzMC9G'
  +   'aWx0ZXIvRmxhdGVEZWNvZGU+PgpzdHJlYW0KeNo9jL0KQjEMhfc8Rd7ANmlz7gVxEFzchGzi1hYHHVx8flOVSyA5Px+hFx2d'
  +   'MqeYzBAGEvuTdvf+eHMW9sHXfckoKFatx15tWJcE2BpukWTZdMsbgppNEAkyUwg0KJsqbotMoxnSrGL5UhUK3T6HNw2N36d/'
  +   '3g83P9PJ6UIfvRYqDAplbmRzdHJlYW0KZW5kb2JqCgp4cmVmCjAgNwowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwNDIg'
  +   'MDAwMDAgbiAKMDAwMDAwMDEyMCAwMDAwMCBuIAowMDAwMDAwMTcyIDAwMDAwIG4gCjAwMDAwMDAyMTMgMDAwMDAgbiAKMDAw'
  +   'MDAwMDMyMCAwMDAwMCBuIAowMDAwMDAwNDA5IDAwMDAwIG4gCgp0cmFpbGVyCjw8L1NpemUgNy9Sb290IDEgMCBSL0lEWzwz'
  +   'MUMzQkUzQUMzOEE0Q0MyODgxMTAwNkUyMUMzQTcyNT48MjcxRUQ4QUVBREFGQjEyRkNFNEJEQTFFQUU0RjgyODA+XT4+CnN0'
  +   'YXJ0eHJlZgo2MDgKJSVFT0YK';

/** 带真实文本层的单页 PDF 夹具（由 PyMuPDF 生成，避免测试依赖 Python 环境） */
function buildTextPdf() {
  return Buffer.from(TEXT_PDF_BASE64, 'base64');
}

function buildBlankPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>',
    '<< /Length 0 >>\nstream\n\nendstream',
  ];
  let output = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(output, 'latin1'));
    output += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(output, 'latin1');
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach((offset) => {
    output += `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(output, 'latin1');
}

test('PDF 使用内置 pdfjs 解析文本层，不依赖 Python', async () => {
  const result = await parser.parseDocument({ buffer: buildTextPdf(), fileName: 'node-parser.pdf' });
  assert.equal(result.meta.degraded, false);
  assert.equal(result.meta.engine, 'pdfjs');
  assert.equal(result.meta.pageCount, 1);
  assert.ok(result.text.includes('micro-expression recognition'));
  assert.ok(result.sections.length >= 1);
});

test('无文本层 PDF 标记为 placeholder，且不进入论文问答切片', async () => {
  const result = await parser.parseDocument({ buffer: buildBlankPdf(), fileName: 'blank.pdf' });
  assert.equal(result.meta.degraded, true);
  assert.equal(result.meta.engine, 'placeholder');
  const doc = { id: 'd_blank', title: result.title, structured: { sections: result.sections }, parse_meta: result.meta };
  assert.deepEqual(rag.chunksFromDocument(doc), []);
});

test('CAJ 检测到内嵌 PDF 时真正解析正文，而不是直接降级', async () => {
  const buffer = Buffer.concat([Buffer.from('CAJ-C\0\0\0\0', 'latin1'), buildTextPdf()]);
  const result = await parser.parseDocument({ buffer, fileName: 'embedded.caj' });
  assert.equal(result.meta.degraded, false);
  assert.match(result.meta.engine, /caj-embedded-pdf\+pdfjs/);
  assert.ok(result.text.includes('micro-expression recognition'));
});

test('知识解析启发式摘要只使用原文内容并覆盖七段', () => {
  const doc = {
    title: 'A Test Paper',
    abstract: 'This paper studies micro-expression recognition with attention priors.',
    structured: {
      sections: [
        { id: 's1', title: '1. Introduction', paragraphs: ['Micro-expression recognition is challenging in affective computing.'] },
        { id: 's2', title: '2. Method', paragraphs: ['We inject action-unit priors into a transformer backbone.'] },
        { id: 's3', title: '3. Experiments', paragraphs: ['Experiments use CASME II and SAMM under LOSO validation.'] },
        { id: 's4', title: '4. Conclusion', paragraphs: ['Attention with action-unit priors generalizes across datasets.'] },
      ],
    },
  };
  const seven = documentAnalysis.heuristicSeven(doc);
  assert.equal(seven.length, 7);
  assert.match(seven[0].text, /Micro-expression recognition is challenging/);
  assert.match(seven[2].text, /action-unit priors/);
  const mindmap = documentAnalysis.heuristicMindmap(doc);
  assert.equal(mindmap.title, 'A Test Paper');
  assert.equal(mindmap.children.length, 4);
});

test('模型返回缺项时规范化回退为原文启发式，不输出空段', () => {
  const doc = { title: 'T', abstract: 'Abstract text.', structured: { sections: [{ id: 's1', title: 'Method', paragraphs: ['Method text.'] }] } };
  const normalized = documentAnalysis._internal.normalizeSeven({ seven_summary: [{ key: '一、研究背景 (Background)', text: 'Only one item' }] }, doc);
  assert.equal(normalized.length, 7);
  assert.ok(normalized.every((item) => item.text.trim().length > 0));
});
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { OutputMediaStage, mediaAssets } from './media-preview';
import type { Lang } from './types';

const say = (lang: Lang, zh: string, en: string) => (lang === 'zh' ? zh : en);

function safeLinkUrl(uri: unknown): uri is string {
  if (typeof uri !== 'string' || !uri) return false;
  if (uri.startsWith('/api/') && !uri.includes('..') && !uri.startsWith('//')) return true;
  try {
    const url = new URL(uri);
    return !url.username && !url.password && (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)));
  } catch {
    return false;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isHtmlDocument(text: string): boolean {
  const trimmed = text.trim().slice(0, 200).toLowerCase();
  return trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html') || (trimmed.includes('<body') && trimmed.includes('</body>'));
}

function isArtifactList(value: unknown): value is { name: string; url: string }[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      item =>
        isPlainObject(item) &&
        typeof item.name === 'string' &&
        typeof item.url === 'string' &&
        safeLinkUrl(item.url)
    )
  );
}

function isTabularArray(value: unknown): value is Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  if (!value.every(item => isPlainObject(item))) return false;
  const keys = new Set<string>();
  for (const row of value.slice(0, 10)) {
    for (const key of Object.keys(row)) keys.add(key);
  }
  if (keys.size === 0 || keys.size > 10) return false;
  if (keys.size === 1 && keys.has('text')) return false;
  // Avoid turning media descriptors into tables.
  if (keys.has('media_type') && keys.has('uri')) return false;
  return true;
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value.length > 160 ? value.slice(0, 160) + '…' : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const serialized = JSON.stringify(value);
  return serialized.length > 120 ? serialized.slice(0, 120) + '…' : serialized;
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(<Fragment key={key++}>{text.slice(lastIndex, match.index)}</Fragment>);
    }
    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(<code key={key++} className="out-inline-code">{raw.slice(1, -1)}</code>);
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(<strong key={key++}>{raw.slice(2, -2)}</strong>);
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) {
    tokens.push(<Fragment key={key++}>{text.slice(lastIndex)}</Fragment>);
  }
  return tokens;
}

function MarkdownView({ text }: { text: string }) {
  const blocks = useMemo(() => {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const result: ReactNode[] = [];
    let i = 0;
    let key = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }
      if (line.trimStart().startsWith('```')) {
        const fenceLang = line.trim().slice(3).trim();
        const codeLines: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trimStart().startsWith('```')) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        result.push(
          <pre key={key++} className="out-code-block" data-lang={fenceLang || undefined}>
            <code>{codeLines.join('\n')}</code>
          </pre>
        );
        continue;
      }
      const heading = /^(#{1,4})\s+(.+)$/.exec(line);
      if (heading) {
        const level = heading[1].length;
        result.push(
          <div key={key++} className={`out-md-h out-md-h${level}`}>
            {renderInlineMarkdown(heading[2])}
          </div>
        );
        i++;
        continue;
      }
      if (/^\s*[-*•]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*•]\s+/, ''));
          i++;
        }
        result.push(
          <ul key={key++} className="out-md-list">
            {items.map((item, idx) => <li key={idx}>{renderInlineMarkdown(item)}</li>)}
          </ul>
        );
        continue;
      }
      if (/^\s*\d+\.\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
          i++;
        }
        result.push(
          <ol key={key++} className="out-md-list">
            {items.map((item, idx) => <li key={idx}>{renderInlineMarkdown(item)}</li>)}
          </ol>
        );
        continue;
      }
      // Markdown pipe table detection
      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const parseRow = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
        const headers = parseRow(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          rows.push(parseRow(lines[i]));
          i++;
        }
        result.push(
          <div key={key++} className="out-table-wrap">
            <table className="out-table">
              <thead><tr>{headers.map((h, idx) => <th key={idx}>{h}</th>)}</tr></thead>
              <tbody>{rows.map((r, rIdx) => <tr key={rIdx}>{headers.map((_, cIdx) => <td key={cIdx}>{renderInlineMarkdown(r[cIdx] ?? '')}</td>)}</tr>)}</tbody>
            </table>
          </div>
        );
        continue;
      }
      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^\s*[-*•]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !lines[i].trimStart().startsWith('```')
      ) {
        paraLines.push(lines[i]);
        i++;
      }
      result.push(<p key={key++} className="out-md-p">{renderInlineMarkdown(paraLines.join('\n'))}</p>);
    }
    return result;
  }, [text]);

  return <div className="out-markdown">{blocks}</div>;
}

function DataTableView({ rows, lang }: { rows: Record<string, unknown>[]; lang: Lang }) {
  const columns = useMemo(() => {
    const keys: string[] = [];
    for (const row of rows.slice(0, 15)) {
      for (const k of Object.keys(row)) {
        if (!keys.includes(k)) keys.push(k);
      }
    }
    return keys.slice(0, 8);
  }, [rows]);
  const visible = rows.slice(0, 30);

  return (
    <div className="out-table-wrap">
      <table className="out-table">
        <thead>
          <tr>{columns.map(col => <th key={col}>{col}</th>)}</tr>
        </thead>
        <tbody>
          {visible.map((row, idx) => (
            <tr key={idx}>
              {columns.map(col => <td key={col}>{formatCell(row[col])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > visible.length && (
        <div className="out-table-more">
          {say(lang, `已展示前 ${visible.length} 行，共 ${rows.length} 行`, `Showing ${visible.length} of ${rows.length} rows`)}
        </div>
      )}
    </div>
  );
}

function HtmlPreviewBlock({ html, lang }: { html: string; lang: Lang }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="out-html-card">
      <div className="out-html-bar">
        <span className="meta-pill">HTML</span>
        <span className="out-html-size">{html.length} {say(lang, '字符', 'chars')}</span>
        <button type="button" className="text-action" onClick={() => setOpen(v => !v)}>
          {open ? say(lang, '收起预览', 'Hide preview') : say(lang, '沙盒预览', 'Sandboxed preview')}
        </button>
      </div>
      {open && (
        <iframe
          className="out-html-frame"
          title={say(lang, 'HTML 安全预览', 'HTML sandboxed preview')}
          sandbox=""
          srcDoc={html}
        />
      )}
    </div>
  );
}

function ArtifactListView({ items, lang }: { items: { name: string; url: string }[]; lang: Lang }) {
  return (
    <div className="out-artifact-list">
      {items.map((item, idx) => {
        const isImg = /\.(svg|png|jpe?g|webp|gif)(\?|$)/i.test(item.name) || /\.(svg|png|jpe?g|webp|gif)(\?|$)/i.test(item.url);
        return (
          <div key={`${item.url}-${idx}`} className="out-artifact-card">
            <div className="out-artifact-head">
              <strong>{item.name}</strong>
              <a href={item.url} target="_blank" rel="noopener noreferrer">{say(lang, '打开', 'Open')}</a>
            </div>
            {isImg && <img className="out-artifact-img" src={item.url} alt={item.name} loading="lazy" referrerPolicy="no-referrer" />}
          </div>
        );
      })}
    </div>
  );
}

function FormattedValue({ value, lang, showMedia }: { value: unknown; lang: Lang; showMedia: boolean }) {
  const media = useMemo(() => (showMedia ? mediaAssets(value) : []), [value, showMedia]);

  if (value === null || value === undefined) {
    return <p className="hint">—</p>;
  }
  if (typeof value === 'string') {
    if (!value.trim()) return <p className="hint">{say(lang, '空文本', 'Empty string')}</p>;
    if (isHtmlDocument(value)) return <HtmlPreviewBlock html={value} lang={lang} />;
    return <MarkdownView text={value} />;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return <div className="out-scalar-pill">{String(value)}</div>;
  }
  if (isArtifactList(value)) {
    return <ArtifactListView items={value} lang={lang} />;
  }
  if (isTabularArray(value)) {
    return (
      <div className="out-stack">
        {media.length > 0 && <OutputMediaStage value={value} lang={lang} />}
        <DataTableView rows={value} lang={lang} />
      </div>
    );
  }
  if (Array.isArray(value)) {
    const textItems = value
      .map(item => (typeof item === 'string' ? item : isPlainObject(item) && typeof item.text === 'string' && Object.keys(item).length === 1 ? item.text : null))
      .filter((x): x is string => x !== null);
    if (textItems.length === value.length && textItems.length > 0) {
      return (
        <div className="out-stack">
          {textItems.map((text, idx) => (
            <div key={idx} className="out-item-card">
              <div className="out-item-index">#{idx + 1}</div>
              <MarkdownView text={text} />
            </div>
          ))}
        </div>
      );
    }
    return (
      <div className="out-stack">
        {media.length > 0 && <OutputMediaStage value={value} lang={lang} />}
        <pre className="json-block">{JSON.stringify(value, null, 2)}</pre>
      </div>
    );
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value);
    if (!entries.length) return <p className="hint">{'{}'}</p>;
    if (entries.length === 1 && typeof entries[0][1] === 'string' && ['text', 'answer', 'reply', 'content', 'summary', 'markdown', 'notes'].includes(entries[0][0])) {
      const text = entries[0][1];
      return isHtmlDocument(text) ? <HtmlPreviewBlock html={text} lang={lang} /> : <MarkdownView text={text} />;
    }

    const scalars: [string, unknown][] = [];
    const richFields: [string, unknown][] = [];
    for (const [k, v] of entries) {
      if (v === null || typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && v.length <= 72 && !v.includes('\n') && !isHtmlDocument(v))) {
        scalars.push([k, v]);
      } else {
        richFields.push([k, v]);
      }
    }

    return (
      <div className="out-stack">
        {media.length > 0 && <OutputMediaStage value={value} lang={lang} />}
        {scalars.length > 0 && (
          <dl className="out-kv-grid">
            {scalars.map(([k, v]) => (
              <div key={k} className="out-kv-item">
                <dt>{k}</dt>
                <dd>{v === null ? 'null' : String(v)}</dd>
              </div>
            ))}
          </dl>
        )}
        {richFields.map(([k, v]) => (
          <section key={k} className="out-field-block">
            <div className="out-field-label">
              <span>{k}</span>
              {Array.isArray(v) && <small>{v.length}</small>}
            </div>
            {typeof v === 'string' ? (
              isHtmlDocument(v) ? <HtmlPreviewBlock html={v} lang={lang} /> : <MarkdownView text={v} />
            ) : isArtifactList(v) ? (
              <ArtifactListView items={v} lang={lang} />
            ) : isTabularArray(v) ? (
              <DataTableView rows={v} lang={lang} />
            ) : Array.isArray(v) && v.length > 0 && v.every(item => typeof item === 'string') ? (
              <ul className="out-md-list">
                {(v as string[]).map((item, idx) => <li key={idx}>{renderInlineMarkdown(item)}</li>)}
              </ul>
            ) : Array.isArray(v) && v.every(item => isPlainObject(item) && typeof item.text === 'string' && Object.keys(item).length === 1) ? (
              <div className="out-stack">
                {(v as { text: string }[]).map((item, idx) => (
                  <div key={idx} className="out-item-card">
                    <div className="out-item-index">#{idx + 1}</div>
                    <MarkdownView text={item.text} />
                  </div>
                ))}
              </div>
            ) : (
              <pre className="json-block out-nested-json">{JSON.stringify(v, null, 2)}</pre>
            )}
          </section>
        ))}
      </div>
    );
  }
  return <pre className="json-block">{JSON.stringify(value, null, 2)}</pre>;
}

function detectFormatTag(value: unknown, lang: Lang, showMedia: boolean): string {
  if (value === null || value === undefined) return say(lang, '空', 'Empty');
  const media = showMedia ? mediaAssets(value) : [];
  if (media.length > 0) {
    const kinds = new Set(media.map(m => m.kind));
    if (kinds.has('video')) return say(lang, `视频 · ${media.length}`, `Video · ${media.length}`);
    if (kinds.has('audio')) return say(lang, `音频 · ${media.length}`, `Audio · ${media.length}`);
    return say(lang, `图片 · ${media.length}`, `Image · ${media.length}`);
  }
  if (typeof value === 'string') {
    return isHtmlDocument(value) ? 'HTML' : say(lang, '文本', 'Text');
  }
  if (isArtifactList(value)) return say(lang, `产物 · ${value.length}`, `Artifacts · ${value.length}`);
  if (isTabularArray(value)) return say(lang, `表格 · ${value.length} 行`, `Table · ${value.length} rows`);
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && typeof value[keys[0]] === 'string') return say(lang, '文本', 'Text');
    const hasTable = Object.values(value).some(v => isTabularArray(v));
    if (hasTable) return say(lang, '报告与表格', 'Structured + table');
    return say(lang, `结构化 · ${keys.length} 项`, `Structured · ${keys.length}`);
  }
  return 'JSON';
}

export function OutputRenderer({
  value,
  lang,
  title,
  emptyText,
  showMedia = true,
  defaultRaw = false,
}: {
  value: unknown;
  lang: Lang;
  title?: string;
  emptyText?: string;
  showMedia?: boolean;
  defaultRaw?: boolean;
}) {
  const [raw, setRaw] = useState(defaultRaw);
  const tag = useMemo(() => detectFormatTag(value, lang, showMedia), [value, lang, showMedia]);

  if (value === null || value === undefined) {
    return (
      <div className="out-renderer">
        {title && <div className="out-renderer-bar"><span className="out-renderer-title">{title}</span></div>}
        <p className="hint">{emptyText ?? say(lang, '暂无数据', 'No data')}</p>
      </div>
    );
  }

  return (
    <div className="out-renderer">
      <div className="out-renderer-bar">
        {title && <span className="out-renderer-title">{title}</span>}
        <span className="out-type-tag">{tag}</span>
        <button
          type="button"
          className={`out-raw-toggle${raw ? ' active' : ''}`}
          aria-pressed={raw}
          onClick={() => setRaw(v => !v)}
        >
          {raw ? say(lang, '格式化', 'Formatted') : 'JSON'}
        </button>
      </div>
      {raw ? (
        <pre className="json-block out-raw-pre">
          {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
        </pre>
      ) : (
        <FormattedValue value={value} lang={lang} showMedia={showMedia} />
      )}
    </div>
  );
}

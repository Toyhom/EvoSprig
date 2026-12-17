import { useEffect, useMemo, useState } from 'react';
import type { Lang } from './types';

export type MediaAsset = { uri: string; kind: 'image' | 'video' | 'audio'; label: string; poster?: string };

function safeUrl(uri: unknown, allowDataImage: boolean): uri is string {
  if (typeof uri !== 'string' || !uri) return false;
  if (allowDataImage && uri.length < 2 * 1024 * 1024 && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(uri)) {
    return true;
  }
  if (uri.startsWith('/api/') && !uri.includes('..') && !uri.startsWith('//')) return true;
  try {
    const url = new URL(uri);
    return !url.username && !url.password && (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)));
  } catch {
    return false;
  }
}

export function mediaAssets(value: unknown): MediaAsset[] {
  const assets: MediaAsset[] = [];
  const seen = new Set<string>();
  let visited = 0;
  function visit(item: unknown, path: string[], depth: number, poster?: unknown) {
    if (++visited > 1200 || depth > 16 || assets.length >= 12 || !item || typeof item !== 'object') return;
    const entry = item as Record<string, unknown>;
    const mediaType = String(entry.media_type ?? '');
    const kind = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'].includes(mediaType) ? 'image'
      : ['video/mp4', 'video/webm'].includes(mediaType) ? 'video'
      : mediaType.startsWith('audio/') ? 'audio' : null;
    if (kind && typeof entry.uri === 'string' && !seen.has(entry.uri)) {
      if (safeUrl(entry.uri, kind === 'image')) {
        seen.add(entry.uri);
        const explicitPoster = entry.poster ?? poster;
        const caption = typeof entry.label === 'string' && entry.label.trim()
          ? entry.label.trim()
          : (path.join(' / ') || 'Media');
        assets.push({
          uri: entry.uri,
          kind,
          label: caption,
          ...(kind === 'video' && safeUrl(explicitPoster, true) ? { poster: explicitPoster } : {}),
        });
      }
      return;
    }
    for (const [name, child] of Object.entries(item)) {
      if (visited >= 1200 || assets.length >= 12) break;
      const frame = name === 'tail' ? entry.last_frame : entry.frame ?? entry.first_frame;
      const preview = frame && typeof frame === 'object' ? (frame as Record<string, unknown>).uri : undefined;
      visit(child, [...path, name], depth + 1, preview);
    }
  }
  visit(value, [], 0);
  return assets;
}

export function MediaPreview({ value, lang }: { value: unknown; lang: Lang }) {
  const assets = useMemo(() => mediaAssets(value), [value]);
  const [visible, setVisible] = useState(false);
  if (!assets.length) return null;
  return <section className="media-preview" aria-label={lang === 'zh' ? '媒体资产' : 'Media assets'}>
    <button aria-expanded={visible} onClick={() => setVisible(!visible)}>
      {lang === 'zh' ? (visible ? '收起媒体' : '查看媒体') : (visible ? 'Hide media' : 'Show media')} · {assets.length}
    </button>
    {visible && <div className="media-grid">{assets.map(asset => <figure key={asset.uri}>
      {asset.kind === 'image'
        ? <img src={asset.uri} alt={asset.label} loading="lazy" referrerPolicy="no-referrer" />
        : asset.kind === 'audio'
          ? <div className="media-audio-box"><audio src={asset.uri} controls preload="none" /></div>
          : <video src={asset.uri} poster={asset.poster} controls preload="none" playsInline />}
      <figcaption><span>{asset.label}</span><a href={asset.uri} target="_blank" rel="noopener noreferrer">
        {lang === 'zh' ? '打开原文件' : 'Open asset'}
      </a></figcaption>
    </figure>)}</div>}
  </section>;
}

export function OutputMediaStage({ value, lang }: { value: unknown; lang: Lang }) {
  const assets = useMemo(() => mediaAssets(value), [value]);
  const ordered = useMemo(() => {
    const videos = assets.filter(a => a.kind === 'video');
    const images = assets.filter(a => a.kind === 'image');
    const audios = assets.filter(a => a.kind === 'audio');
    return [...videos, ...images, ...audios];
  }, [assets]);
  const images = useMemo(() => ordered.filter(a => a.kind === 'image'), [ordered]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [comparing, setComparing] = useState(false);
  const [leftIdx, setLeftIdx] = useState(0);
  const [rightIdx, setRightIdx] = useState(1);
  const [zoomMode, setZoomMode] = useState<null | 'single' | 'compare'>(null);

  useEffect(() => {
    if (!zoomMode) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setZoomMode(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomMode]);

  if (!ordered.length) return null;
  const safeIndex = selectedIndex < ordered.length ? selectedIndex : 0;
  const current = ordered[safeIndex];
  const canCompare = images.length >= 2;
  const isCompare = canCompare && comparing;
  const safeLeft = leftIdx < images.length ? leftIdx : 0;
  const safeRight = rightIdx < images.length ? rightIdx : Math.min(1, images.length - 1);
  const leftAsset = images[safeLeft];
  const rightAsset = images[safeRight];
  const shortLabel = (label: string) => label.split('/').pop()?.trim() || label;

  return (
    <div className="output-media-stage">
      {isCompare && leftAsset && rightAsset ? (
        <div className="media-compare-panel" aria-label={lang === 'zh' ? '媒体并排对比' : 'Side-by-side media comparison'}>
          <div className="media-compare-grid">
            <figure className="media-compare-card">
              <div className="media-compare-frame" onClick={() => setZoomMode('compare')}>
                <img src={leftAsset.uri} alt={leftAsset.label} referrerPolicy="no-referrer" />
              </div>
              <figcaption>
                {images.length > 2 ? (
                  <select
                    className="media-compare-select"
                    aria-label={lang === 'zh' ? '左侧对比图' : 'Left comparison image'}
                    value={safeLeft}
                    onChange={e => setLeftIdx(Number(e.target.value))}
                  >
                    {images.map((item, idx) => (
                      <option key={item.uri} value={idx}>{shortLabel(item.label)}</option>
                    ))}
                  </select>
                ) : (
                  <span title={leftAsset.label}>{shortLabel(leftAsset.label)}</span>
                )}
              </figcaption>
            </figure>
            <figure className="media-compare-card">
              <div className="media-compare-frame" onClick={() => setZoomMode('compare')}>
                <img src={rightAsset.uri} alt={rightAsset.label} referrerPolicy="no-referrer" />
              </div>
              <figcaption>
                {images.length > 2 ? (
                  <select
                    className="media-compare-select"
                    aria-label={lang === 'zh' ? '右侧对比图' : 'Right comparison image'}
                    value={safeRight}
                    onChange={e => setRightIdx(Number(e.target.value))}
                  >
                    {images.map((item, idx) => (
                      <option key={item.uri} value={idx}>{shortLabel(item.label)}</option>
                    ))}
                  </select>
                ) : (
                  <span title={rightAsset.label}>{shortLabel(rightAsset.label)}</span>
                )}
              </figcaption>
            </figure>
          </div>
          <div className="media-stage-meta">
            <span className="media-stage-label">
              {lang === 'zh' ? `并排对比 · ${images.length} 张画面` : `Side-by-side · ${images.length} frames`}
            </span>
            <div className="media-stage-actions">
              <button
                type="button"
                className="media-mode-btn"
                onClick={() => setZoomMode('compare')}
              >
                {lang === 'zh' ? '放大查看' : 'Zoom'}
              </button>
              <button
                type="button"
                className="media-mode-btn active"
                aria-pressed={true}
                onClick={() => setComparing(false)}
              >
                {lang === 'zh' ? '单屏视图' : 'Single view'}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className={`media-stage${current.kind === 'audio' ? ' is-audio' : ''}`}>
            {current.kind === 'video' ? (
              <video
                key={current.uri}
                src={current.uri}
                poster={current.poster}
                controls
                preload="metadata"
                playsInline
              />
            ) : current.kind === 'audio' ? (
              <div className="media-audio-stage">
                <span className="media-audio-tag">AUDIO</span>
                <audio key={current.uri} src={current.uri} controls preload="metadata" />
              </div>
            ) : (
              <img
                key={current.uri}
                src={current.uri}
                alt={current.label}
                referrerPolicy="no-referrer"
                onClick={() => setZoomMode('single')}
              />
            )}
          </div>
          <div className="media-stage-meta">
            <span className="media-stage-label" title={current.label}>{current.label}</span>
            <div className="media-stage-actions">
              {current.kind === 'image' && (
                <button
                  type="button"
                  className="media-mode-btn"
                  onClick={() => setZoomMode('single')}
                >
                  {lang === 'zh' ? '放大查看' : 'Zoom'}
                </button>
              )}
              {canCompare && (
                <button
                  type="button"
                  className="media-mode-btn"
                  aria-pressed={false}
                  onClick={() => setComparing(true)}
                >
                  {lang === 'zh' ? '并排对比' : 'Compare'}
                </button>
              )}
              <a href={current.uri} target="_blank" rel="noopener noreferrer">
                {lang === 'zh' ? '打开原文件' : 'Open'}
              </a>
            </div>
          </div>
        </>
      )}
      {ordered.length > 1 && (
        <div className="thumb-row" role="list" aria-label={lang === 'zh' ? '输出媒体列表' : 'Output media'}>
          {ordered.slice(0, 6).map((asset, idx) => (
            <button
              type="button"
              key={asset.uri}
              className={`thumb-btn${!isCompare && idx === safeIndex ? ' active' : ''}`}
              onClick={() => { setComparing(false); setSelectedIndex(idx); }}
            >
              {asset.kind === 'image' ? (
                <img src={asset.uri} alt={asset.label} loading="lazy" referrerPolicy="no-referrer" />
              ) : asset.kind === 'audio' ? (
                <div className="thumb-video-fallback">AUDIO</div>
              ) : asset.poster ? (
                <img src={asset.poster} alt={asset.label} loading="lazy" referrerPolicy="no-referrer" />
              ) : (
                <div className="thumb-video-fallback">MP4</div>
              )}
              <span>{shortLabel(asset.label)}</span>
            </button>
          ))}
        </div>
      )}
      {zoomMode && (
        <div
          className="media-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={lang === 'zh' ? '媒体放大预览' : 'Enlarged media preview'}
          onClick={() => setZoomMode(null)}
        >
          <div className="media-lightbox" onClick={e => e.stopPropagation()}>
            <div className="media-lightbox-head">
              <strong>
                {zoomMode === 'compare'
                  ? (lang === 'zh' ? '并排放大对比' : 'Side-by-side comparison')
                  : current.label}
              </strong>
              <button type="button" className="media-mode-btn" onClick={() => setZoomMode(null)}>
                {lang === 'zh' ? '关闭' : 'Close'}
              </button>
            </div>
            {zoomMode === 'compare' && leftAsset && rightAsset ? (
              <div className="media-lightbox-compare">
                <figure>
                  <img src={leftAsset.uri} alt={leftAsset.label} referrerPolicy="no-referrer" />
                  <figcaption>{leftAsset.label}</figcaption>
                </figure>
                <figure>
                  <img src={rightAsset.uri} alt={rightAsset.label} referrerPolicy="no-referrer" />
                  <figcaption>{rightAsset.label}</figcaption>
                </figure>
              </div>
            ) : (
              <figure className="media-lightbox-single">
                <img src={current.uri} alt={current.label} referrerPolicy="no-referrer" />
                <figcaption>{current.label}</figcaption>
              </figure>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

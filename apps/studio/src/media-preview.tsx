import { useMemo, useState } from 'react';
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
  const [selectedIndex, setSelectedIndex] = useState(0);
  if (!ordered.length) return null;
  const safeIndex = selectedIndex < ordered.length ? selectedIndex : 0;
  const current = ordered[safeIndex];

  return (
    <div className="output-media-stage">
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
          <img key={current.uri} src={current.uri} alt={current.label} referrerPolicy="no-referrer" />
        )}
      </div>
      <div className="media-stage-meta">
        <span className="media-stage-label" title={current.label}>{current.label}</span>
        <a href={current.uri} target="_blank" rel="noopener noreferrer">
          {lang === 'zh' ? '打开原文件' : 'Open'}
        </a>
      </div>
      {ordered.length > 1 && (
        <div className="thumb-row" role="list" aria-label={lang === 'zh' ? '输出媒体列表' : 'Output media'}>
          {ordered.slice(0, 6).map((asset, idx) => (
            <button
              type="button"
              key={asset.uri}
              className={`thumb-btn${idx === safeIndex ? ' active' : ''}`}
              onClick={() => setSelectedIndex(idx)}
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
              <span>{asset.label.split('/').pop()?.trim() || asset.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

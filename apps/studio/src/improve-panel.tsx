import { useEffect, useMemo, useState } from 'react';
import { Icon } from './studio-ui';
import { OutputMediaStage, mediaAssets } from './media-preview';
import { usedResources, type Api, type Document, type Graph, type Lang, type NodeSpec } from './types';

type Props = {
  doc: Document;
  api: Api;
  lang: Lang;
  onError: (error: unknown) => void;
  dirty: boolean;
  initialTarget?: string;
  initialStudyId?: string;
  onRunRelease?: (versionId: string) => void;
  onExportRelease?: (versionId: string) => void;
};
const json = (value: unknown) => JSON.stringify(value, null, 2);
const post = (body?: unknown): RequestInit => ({ method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) });
const say = (lang: Lang, zh: string, en: string) => (lang === 'zh' ? zh : en);

type MetricSpec = {
  kind?: string;
  target?: string;
  node?: string | null;
  components?: MetricSpec[];
};
type SuiteInfo = {
  suite_id: string;
  suite: {
    id: string;
    metric?: MetricSpec;
    search: unknown[];
    selection: unknown[];
    release: unknown[];
    test: unknown[];
  };
};

function suiteTargetNode(metric?: MetricSpec): string | null {
  if (!metric) return null;
  if (metric.kind === 'composite' && Array.isArray(metric.components) && metric.components.length) {
    const nodes = new Set<string>();
    for (const child of metric.components) {
      const target = suiteTargetNode(child);
      if (!target) return null;
      nodes.add(target);
    }
    return nodes.size === 1 ? [...nodes][0] : null;
  }
  return metric.target === 'node' && metric.node ? metric.node : null;
}
type PresetSuite = {
  id: string;
  description?: string;
  target_node?: string | null;
  suite: Record<string, unknown>;
};
type ReportSummary = { score: number; count: number; tags: Record<string, number> };
type HistoryPoint = { score?: number; search_score?: number; selection_score?: number; round?: number; label?: string };
export type StudyEvent = { sequence?: number; time?: number; type: string; data?: Record<string, unknown> };
export type Study = {
  id: string;
  status: string;
  base_version?: string;
  created_at?: number;
  events?: StudyEvent[];
  usage: Record<string, number>;
  error: string | null;
  config: { method: string; target?: { node: string; modules?: string[] } };
  result: null | {
    base_version?: string;
    selected_version: string;
    candidate_changed?: boolean;
    search_status?: string;
    gate: { passed: boolean; gain?: number; reasons: string[] };
    reports: Record<string, Record<string, ReportSummary>>;
    method: { implementation?: string; status?: string; stop_reason?: string; history?: HistoryPoint[] };
    usage: Record<string, number>;
  };
};
type Release = { revision: number; version_id: string | null; reason?: string };
type Comparison = {
  candidate_changed?: boolean;
  spec_diff?: string | null;
  resource_changes?: Record<string, { role: string; before: string; after: string }>;
  cases: { input: unknown; baseline: { output: unknown; score: number }; evolved: { output: unknown; score: number } }[];
};

const demoSuite = {
  id: 'my-evaluation',
  metric: { kind: 'exact', output_path: 'answer', normalize_text: true },
  search: [{ id: 'search-1', input: { question: 'search example' }, expected: 'expected answer' }],
  selection: [{ id: 'selection-1', input: { question: 'selection example' }, expected: 'expected answer' }],
  release: [
    { id: 'release-1', input: { question: 'release example one' }, expected: 'expected answer' },
    { id: 'release-2', input: { question: 'release example two' }, expected: 'expected answer' },
  ],
  test: [{ id: 'test-1', input: { question: 'sealed example' }, expected: 'expected answer' }],
};

const STRUCTURED_METHODS = ['opro', 'ahe', 'meta_harness', 'rrsi', 'adas', 'darwinx', 'modular_rsi', 'arbor'];

const STRATEGY_PRESETS = [
  { key: 'opro', zh: '快速精调', en: 'Fast prompt', tag: 'OPRO', structured: true },
  { key: 'mipro', zh: '指令与示范', en: 'Prompt + demos', tag: 'MIPRO', structured: false },
  { key: 'gepa', zh: '反思迭代', en: 'Reflective', tag: 'GEPA', structured: false },
  { key: 'meta_harness', zh: '参数与结构', en: 'Harness', tag: 'Meta-Harness', structured: true },
] as const;

function editableNodes(graph: Graph, prefix = '/graph', label = ''): { path: string; label: string; node: NodeSpec }[] {
  return Object.entries(graph.nodes).flatMap(([id, node]) => [
    ...(['agent', 'model', 'code'].includes(node.type) ? [{ path: `${prefix}/nodes/${id}`, label: label + id, node }] : []),
    ...(node.body ? editableNodes(node.body, `${prefix}/nodes/${id}/body`, label + id + ' / ') : []),
    ...Object.entries(node.branches ?? {}).flatMap(([branch, body]) =>
      editableNodes(body, `${prefix}/nodes/${id}/branches/${branch}`, label + id + ' / ' + branch + ' / ')
    ),
  ]);
}

type DiffRow = { kind: 'ctx' | 'del' | 'add'; line: number; text: string };

function diffLines(beforeText: string, afterText: string): DiffRow[] {
  const a = beforeText.split('\n');
  const b = afterText.split('\n');
  if (a.length * b.length > 120_000) {
    return [
      ...a.map((text, i) => ({ kind: 'del' as const, line: i + 1, text })),
      ...b.map((text, i) => ({ kind: 'add' as const, line: i + 1, text })),
    ];
  }
  const m = a.length, n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const rows: DiffRow[] = [];
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      rows.push({ kind: 'ctx', line: j + 1, text: a[i] });
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rows.push({ kind: 'del', line: i + 1, text: a[i] });
      i++;
    } else {
      rows.push({ kind: 'add', line: j + 1, text: b[j] });
      j++;
    }
  }
  while (i < m) { rows.push({ kind: 'del', line: i + 1, text: a[i] }); i++; }
  while (j < n) { rows.push({ kind: 'add', line: j + 1, text: b[j] }); j++; }
  return rows;
}

export function primaryScores(study?: Study) {
  const reports = study?.result?.reports;
  if (reports) {
    for (const split of ['release', 'selection', 'search', 'test']) {
      const group = reports[split];
      if (group && typeof group.baseline?.score === 'number' && typeof group.selected?.score === 'number') {
        return { split, baseline: group.baseline.score, selected: group.selected.score, count: group.selected.count ?? 0, live: false };
      }
    }
  }
  // Live fallback from persisted study.events while running (or when result lacks reports)
  const evals = (study?.events ?? []).filter(
    e => e.type === 'evaluation.completed' && typeof e.data?.score === 'number'
  );
  if (evals.length) {
    const selectionEvals = evals.filter(e => e.data?.split === 'selection');
    const series = selectionEvals.length ? selectionEvals : evals;
    const baseline = Number(series[0].data!.score);
    const best = Math.max(...series.map(e => Number(e.data!.score)));
    const split = String(series[0].data?.split ?? 'search');
    return { split, baseline, selected: best, count: Number(series[0].data?.count ?? 0), live: true };
  }
  return null;
}

type TrajectoryPoint = { label: string; score: number; best: number; split?: string; isValidation?: boolean };

function extractTrajectory(study: Study, studies: Study[], lang: Lang): { points: TrajectoryPoint[]; baselineRef: number; source: 'events' | 'history' | 'splits' | 'studies' | 'pair' } {
  const kpi = primaryScores(study);
  const baseScore = kpi?.baseline ?? 0;

  // 1. Universal live source: study.events (emitted by all 23 algorithms in real time)
  const rawEvents = study.events ?? [];
  const evalEvents = rawEvents.filter(
    e => e.type === 'evaluation.completed' && typeof e.data?.score === 'number'
  );
  if (evalEvents.length >= 1) {
    const selectionOnly = evalEvents.filter(e => e.data?.split === 'selection');
    const chosen = selectionOnly.length >= 2 || (selectionOnly.length === 1 && evalEvents.length <= 2)
      ? selectionOnly
      : evalEvents.filter(e => e.data?.split === 'search').length
        ? evalEvents.filter(e => e.data?.split === 'search')
        : evalEvents;

    // Deduplicate consecutive identical version evaluations if both search/selection appeared, keep progression readable (up to 14 points).
    let runningBest = -Infinity;
    const points: TrajectoryPoint[] = chosen.map((ev, idx) => {
      const score = Number(ev.data!.score);
      runningBest = Math.max(runningBest, score);
      return {
        label: idx === 0 ? say(lang, '基线', 'Base') : `E${idx}`,
        score,
        best: runningBest,
        split: String(ev.data?.split ?? 'search'),
      };
    });

    // Append final paired release validation score when available.
    const releaseSelected = study.result?.reports?.release?.selected?.score;
    const releaseBaseline = study.result?.reports?.release?.baseline?.score;
    if (typeof releaseSelected === 'number') {
      const valBest = Math.max(runningBest, releaseSelected);
      points.push({
        label: say(lang, '验证', 'Release'),
        score: releaseSelected,
        best: valBest,
        split: 'release',
        isValidation: true,
      });
    }

    // Downsample gracefully if there are very many evaluations while always keeping first, best jumps, and last.
    const trimmed = points.length <= 12
      ? points
      : [
          points[0],
          ...points.slice(1, -1).filter((p, i, arr) => {
            const prevBest = i === 0 ? points[0].best : arr[i - 1].best;
            return p.best > prevBest + 1e-6 || i % Math.ceil(arr.length / 8) === 0;
          }).slice(0, 10),
          points[points.length - 1],
        ];

    const baselineRef = typeof releaseBaseline === 'number' ? releaseBaseline : trimmed[0].score;
    return { points: trimmed, baselineRef, source: 'events' };
  }

  // 2. Fallback: algorithm method.history (for imported/legacy records without events)
  const rawHistory = study.result?.method?.history;
  if (Array.isArray(rawHistory) && rawHistory.length >= 2) {
    let runningBest = -Infinity;
    const extracted = rawHistory
      .map((item, idx) => {
        const val = typeof item.selection_score === 'number'
          ? item.selection_score
          : typeof item.score === 'number'
            ? item.score
            : typeof item.search_score === 'number'
              ? item.search_score
              : null;
        if (val === null) return null;
        runningBest = Math.max(runningBest, val);
        return {
          label: item.label || (idx === 0 ? say(lang, '基线', 'Base') : `R${item.round ?? idx}`),
          score: val,
          best: runningBest,
        };
      })
      .filter((x): x is TrajectoryPoint => x !== null);
    if (extracted.length >= 2) {
      const sliced = extracted.slice(0, 10);
      return { points: sliced, baselineRef: sliced[0].score, source: 'history' };
    }
  }

  // 3. Fallback: report splits
  const reports = study.result?.reports;
  if (reports) {
    const order = ['search', 'selection', 'release', 'test'] as const;
    const labels: Record<string, string> = {
      search: say(lang, '搜索', 'Search'),
      selection: say(lang, '选择', 'Select'),
      release: say(lang, '验证', 'Release'),
      test: say(lang, '测试', 'Test'),
    };
    let runningBest = baseScore;
    const splitPoints = order
      .filter(split => reports[split] && typeof reports[split].selected?.score === 'number')
      .map(split => {
        const score = reports[split].selected?.score ?? 0;
        runningBest = Math.max(runningBest, score);
        return { label: labels[split], score, best: runningBest, split };
      });
    if (splitPoints.length >= 2) {
      return { points: splitPoints, baselineRef: baseScore, source: 'splits' };
    }
  }

  // 4. Fallback: cross-study progression
  const completed = studies
    .filter(s => s.status === 'completed' && primaryScores(s))
    .slice(0, 8)
    .reverse();
  if (completed.length >= 2) {
    let runningBest = -Infinity;
    return {
      points: completed.map((s, idx) => {
        const sc = primaryScores(s)!.selected;
        runningBest = Math.max(runningBest, sc);
        return { label: `R${idx + 1}`, score: sc, best: runningBest };
      }),
      baselineRef: primaryScores(completed[0])!.baseline,
      source: 'studies',
    };
  }

  if (kpi) {
    return {
      points: [
        { label: say(lang, '基线', 'Base'), score: kpi.baseline, best: kpi.baseline },
        { label: say(lang, '候选', 'Evolved'), score: kpi.selected, best: Math.max(kpi.baseline, kpi.selected) },
      ],
      baselineRef: kpi.baseline,
      source: 'pair',
    };
  }
  return { points: [], baselineRef: 0, source: 'pair' };
}

function formatCompactValue(value: unknown): string {
  if (value == null) return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 1 && typeof entries[0][1] === 'string') return entries[0][1];
  }
  return json(value);
}

function ScoreTrajectoryChart({ study, studies, lang }: { study: Study; studies: Study[]; lang: Lang }) {
  const { points, baselineRef, source } = useMemo(
    () => extractTrajectory(study, studies, lang),
    [study, studies, lang]
  );

  if (!points.length) return null;

  const isLive = ['queued', 'running'].includes(study.status);
  const w = 520, h = 176, padL = 42, padR = 24, padT = 26, padB = 30;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const xAt = (i: number) => (points.length === 1 ? padL + innerW / 2 : padL + 22 + (i / (points.length - 1)) * (innerW - 44));
  const yAt = (v: number) => padT + (1 - Math.max(0, Math.min(1, v))) * innerH;

  // Monotonic best-so-far envelope + individual trial points (when trials dip below best)
  const hasTrialDip = points.some(p => Math.abs(p.best - p.score) > 0.005);
  const bestPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i)} ${yAt(p.best)}`).join(' ');
  const rawPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i)} ${yAt(p.score)}`).join(' ');
  const areaPath = points.length > 1
    ? `${bestPath} L ${xAt(points.length - 1)} ${padT + innerH} L ${xAt(0)} ${padT + innerH} Z`
    : '';
  const last = points[points.length - 1];
  const improved = last.best > baselineRef + 1e-6;

  return (
    <div className="evo-chart-wrap">
      <div className="evo-chart-legend">
        <span className="evo-legend-item">
          <i className="evo-legend-line is-best" />
          {say(lang, '最优得分上升线', 'Best-so-far curve')}
        </span>
        {hasTrialDip && (
          <span className="evo-legend-item">
            <i className="evo-legend-dot is-trial" />
            {say(lang, '单轮候选', 'Candidate trial')}
          </span>
        )}
        <span className="evo-legend-item">
          <i className="evo-legend-dash" />
          {say(lang, `基线 ${baselineRef.toFixed(2)}`, `Baseline ${baselineRef.toFixed(2)}`)}
        </span>
        {isLive && (
          <span className="evo-live-pill">
            <span className="step-dot step-running" />
            {say(lang, '实时更新', 'Live')}
          </span>
        )}
      </div>
      <svg className="evo-chart" viewBox={`0 0 ${w} ${h}`} fill="none" role="img" aria-label={say(lang, '得分上升曲线', 'Score trajectory')}>
        <defs>
          <linearGradient id="evosprigMonoArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.1" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[1, 0.5, 0].map(tick => (
          <g key={tick}>
            <line x1={padL} y1={yAt(tick)} x2={w - padR} y2={yAt(tick)} stroke="var(--border)" strokeDasharray={tick === 0 ? undefined : '3 4'} />
            <text x={padL - 8} y={yAt(tick) + 3.5} textAnchor="end" fill="var(--muted-soft)" fontSize="10" fontFamily="var(--font-code)">{tick.toFixed(1)}</text>
          </g>
        ))}
        <line x1={padL} y1={yAt(baselineRef)} x2={w - padR} y2={yAt(baselineRef)} stroke="var(--muted-soft)" strokeWidth="1.2" strokeDasharray="4 4" />
        {areaPath && <path d={areaPath} fill="url(#evosprigMonoArea)" />}
        {hasTrialDip && points.length > 1 && (
          <path d={rawPath} stroke="var(--border-strong)" strokeWidth="1.25" strokeDasharray="2 3" strokeLinecap="round" strokeLinejoin="round" />
        )}
        {points.length > 1 && (
          <path d={bestPath} stroke="var(--ink)" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        )}
        {points.map((p, i) => {
          const isFinalWin = i === points.length - 1 && improved;
          const showLabel = points.length <= 7 || i === 0 || i === points.length - 1 || p.best > (points[i - 1]?.best ?? -1) + 0.005;
          return (
            <g key={`${p.label}-${i}`}>
              {hasTrialDip && Math.abs(p.best - p.score) > 0.005 && (
                <circle cx={xAt(i)} cy={yAt(p.score)} r={2.6} fill="var(--panel-bg)" stroke="var(--muted-soft)" strokeWidth={1.3}>
                  <title>{`${p.label} (${p.split ?? source}): ${p.score.toFixed(3)}`}</title>
                </circle>
              )}
              <circle
                cx={xAt(i)}
                cy={yAt(p.best)}
                r={isFinalWin ? 4.6 : 3.3}
                fill={isFinalWin ? 'var(--accent)' : 'var(--panel-bg)'}
                stroke={isFinalWin ? 'var(--panel-bg)' : 'var(--ink)'}
                strokeWidth={isFinalWin ? 2 : 1.8}
              >
                <title>{`${p.label} · ${say(lang, '单轮', 'trial')} ${p.score.toFixed(3)} · ${say(lang, '最优', 'best')} ${p.best.toFixed(3)}`}</title>
              </circle>
              {showLabel && (
                <text
                  x={xAt(i)}
                  y={Math.max(14, yAt(p.best) - 10)}
                  textAnchor="middle"
                  fill={isFinalWin ? 'var(--accent)' : 'var(--ink)'}
                  fontSize="10.5"
                  fontWeight={isFinalWin ? '700' : '600'}
                  fontFamily="var(--font-code)"
                >
                  {p.best.toFixed(2)}
                </text>
              )}
              <text x={xAt(i)} y={h - 8} textAnchor="middle" fill="var(--muted)" fontSize="10" fontFamily="var(--font-sans)">
                {p.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function ImprovePanel({ doc, api, lang, onError, dirty, initialTarget, initialStudyId, onRunRelease, onExportRelease }: Props) {
  const nodes = useMemo(() => editableNodes(doc.spec.graph), [doc.spec.graph]);
  const [configOpen, setConfigOpen] = useState(false);
  const [suites, setSuites] = useState<SuiteInfo[]>([]);
  const [presets, setPresets] = useState<PresetSuite[]>([]);
  const [loadingPreset, setLoadingPreset] = useState(false);
  const [scopeInputsToNode, setScopeInputsToNode] = useState(() => Object.keys(doc.spec.tools ?? {}).length > 0);
  const [studies, setStudies] = useState<Study[]>([]);
  const [release, setRelease] = useState<Release>({ revision: 0, version_id: null });
  const [suiteId, setSuiteId] = useState('');
  const [suiteText, setSuiteText] = useState(json(demoSuite));
  const [suiteName, setSuiteName] = useState('tasks');
  const [taskInputs, setTaskInputs] = useState(json([
    { question: 'example one' },
    { question: 'example two' },
    { question: 'example three' },
    { question: 'example four' },
  ]));
  const [rubric, setRubric] = useState('');
  const [judgeTokens, setJudgeTokens] = useState(512);
  const [methods, setMethods] = useState<Record<string, { name: string; family: string; description: string }>>({
    opro: { name: 'OPRO', family: 'score history', description: '' },
    ape: { name: 'APE', family: 'generate and select', description: '' },
  });
  const [method, setMethod] = useState('opro');
  const [targetPath, setTargetPath] = useState(initialTarget ?? '');
  const [module, setModule] = useState('prompt');
  const [proposer, setProposer] = useState('');
  const [field, setField] = useState('max_tool_rounds');
  const [lower, setLower] = useState(2);
  const [upper, setUpper] = useState(12);
  const [allowed, setAllowed] = useState<string[]>(() => [...usedResources(doc.spec)]);
  const [rounds, setRounds] = useState(1);
  const [targetScore, setTargetScore] = useState('');
  const [patience, setPatience] = useState('');
  const [population, setPopulation] = useState(4);
  const [instructionPool, setInstructionPool] = useState(2);
  const [demoPool, setDemoPool] = useState(1);
  const [maxDemos, setMaxDemos] = useState(1);
  const [demoThreshold, setDemoThreshold] = useState(0.5);
  const [maxEval, setMaxEval] = useState(48);
  const [maxCalls, setMaxCalls] = useState(40);
  const [maxTokens, setMaxTokens] = useState(60000);
  const [maxCandidates, setMaxCandidates] = useState(10);
  const [maxSeconds, setMaxSeconds] = useState(120);
  const [minGain, setMinGain] = useState(0);
  const [minSamples, setMinSamples] = useState(2);
  const [optionsText, setOptionsText] = useState('{}');
  const [structured, setStructured] = useState(false);
  const [spaceText, setSpaceText] = useState(json({ fields: {}, modules: {} }));
  const [mock, setMock] = useState(true);
  const [activeId, setActiveId] = useState(initialStudyId ?? '');
  const [comparison, setComparison] = useState<{ split: string; data: Comparison } | null>(null);
  const [activeDiffKey, setActiveDiffKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const [adoptNotice, setAdoptNotice] = useState('');

  const available = [...usedResources(doc.spec)];
  const proposerBindings = useMemo(() => {
    const grouped = new Map<string, string[]>();
    for (const [alias, spec] of Object.entries(doc.spec.models)) {
      const binding = spec.binding || alias;
      const list = grouped.get(binding) ?? [];
      list.push(alias);
      grouped.set(binding, list);
    }
    return Array.from(grouped.entries()).map(([binding, aliases]) => ({ binding, aliases }));
  }, [doc.spec.models]);
  const targetNode = nodes.find(item => item.path === targetPath)?.node;
  const nodeResources = targetNode
    ? Array.from(new Set([
        ...(module === 'prompt' && typeof targetNode.instructions === 'object' ? [targetNode.instructions.resource] : []),
        ...(module === 'skill' ? (targetNode.skills ?? []) : []),
        ...(module === 'code' ? [targetNode.code, targetNode.output_validator].filter((x): x is string => Boolean(x)) : []),
      ]))
    : available;
  const scopedAllowed = targetPath
    ? (['prompt', 'skill', 'code'].includes(module) ? allowed.filter(name => nodeResources.includes(name)) : [])
    : allowed;
  const guided = Boolean(targetPath) && ['harness', 'memory', 'model'].includes(module);
  const searchSpace = useMemo(() => {
    if (!targetPath || !guided) return undefined;
    if (module === 'model') {
      return { fields: { [`${targetPath}/model`]: { kind: 'choice', choices: Object.keys(doc.spec.models) } }, modules: {} };
    }
    const suffix = module === 'memory' ? `harness/memory/${field}` : `harness/${field}`;
    return { fields: { [`${targetPath}/${suffix}`]: { kind: 'integer', minimum: lower, maximum: upper } }, modules: {} };
  }, [targetPath, guided, module, field, lower, upper, doc.spec.models]);

  function chooseTarget(path: string, nextModule?: string) {
    const kind = nodes.find(item => item.path === path)?.node.type;
    let part = nextModule ?? module;
    if (kind === 'code') part = 'code';
    else if (kind === 'model' && ['harness', 'memory'].includes(part)) part = 'prompt';
    if (['harness', 'memory', 'model'].includes(part) && !STRUCTURED_METHODS.includes(method)) setMethod('opro');
    setTargetPath(path);
    setModule(part);
    setStructured(false);
    setAllowed([...usedResources(doc.spec)]);
    if (part === 'memory') { setField('limit'); setLower(1); setUpper(10); }
    else { setField('max_tool_rounds'); setLower(2); setUpper(12); }
  }

  useEffect(() => {
    if (initialTarget && nodes.some(n => n.path === initialTarget)) chooseTarget(initialTarget);
  }, [initialTarget]);

  useEffect(() => {
    if (initialStudyId) setActiveId(initialStudyId);
  }, [initialStudyId]);

  const scopeReady = !guided || module === 'model' || (!!targetNode?.harness && (module !== 'memory' || !!targetNode.harness.memory));
  const base = `/projects/${doc.id}`;

  useEffect(() => {
    api('/evolution/methods').then(r => r.json()).then(setMethods).catch(onError);
  }, [api]);

  useEffect(() => {
    let alive = true;
    setPresets([]);
    setScopeInputsToNode(Object.keys(doc.spec.tools ?? {}).length > 0);
    api(base + '/preset-suites')
      .then(r => (r.ok ? r.json() : []))
      .then((items: PresetSuite[]) => { if (alive && Array.isArray(items)) setPresets(items); })
      .catch(() => { /* optional presets endpoint */ });
    return () => { alive = false; };
  }, [base, api, doc.id]);

  async function importPresetSuite(preset: PresetSuite) {
    setLoadingPreset(true);
    try {
      const response = await (await api(base + '/suites', post(preset.suite))).json();
      setSuiteId(response.suite_id);
      setMaxCalls(c => Math.max(c, 60));
      setMaxEval(e => Math.max(e, 48));
      setMaxTokens(t => Math.max(t, 120000));
      if (preset.target_node && preset.target_node.startsWith('graph/')) {
        const nodeName = preset.target_node.slice('graph/'.length);
        const pointer = `/graph/nodes/${nodeName}`;
        if (nodes.some(item => item.path === pointer)) {
          chooseTarget(pointer, 'prompt');
        }
      }
      await refresh();
    } catch (e) {
      onError(e);
    } finally {
      setLoadingPreset(false);
    }
  }

  useEffect(() => { setComparison(null); setActiveDiffKey(''); setAdoptNotice(''); }, [activeId, doc.id]);

  async function refresh() {
    const [a, b, c] = await Promise.all([api(base + '/suites'), api(base + '/studies'), api(base + '/release')]);
    const items: SuiteInfo[] = await a.json();
    setSuites(items);
    setSuiteId(current => current || items[0]?.suite_id || '');
    setStudies(await b.json());
    setRelease(await c.json());
  }

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        if (!active) return;
        await refresh();
        if (active) timer = setTimeout(tick, 1500);
      } catch (e) {
        if (active) onError(e);
      }
    };
    void tick();
    return () => { active = false; clearTimeout(timer); };
  }, [doc.id, api]);

  const selected = studies.find(item => item.id === activeId) ?? studies[0];
  const suite = suites.find(item => item.suite_id === suiteId);
  const suiteTotal = suite
    ? suite.suite.search.length + suite.suite.selection.length + suite.suite.release.length + suite.suite.test.length
    : 0;
  const kpi = primaryScores(selected);

  // Auto-load release comparison for the active completed study so diff & outputs display immediately.
  const selectedStudyId = selected?.id ?? '';
  const selectedStudyStatus = selected?.status ?? '';
  const hasReleaseComparison = Boolean(selected?.result?.reports?.release?.baseline && selected?.result?.reports?.release?.selected);
  useEffect(() => {
    if (!selectedStudyId || !['completed', 'budget_exhausted'].includes(selectedStudyStatus) || !hasReleaseComparison) return;
    let alive = true;
    api(`${base}/studies/${selectedStudyId}/comparison?split=release`)
      .then(r => r.json())
      .then((data: Comparison) => {
        if (!alive) return;
        setComparison({ split: 'release', data });
        const keys = Object.keys(data.resource_changes ?? {});
        setActiveDiffKey(keys[0] ?? '');
      })
      .catch(() => { /* ignore transient comparison errors */ });
    return () => { alive = false; };
  }, [selectedStudyId, selectedStudyStatus, hasReleaseComparison, base, api]);

  async function loadSplitComparison(studyId: string, split: string) {
    try {
      const data: Comparison = await (await api(`${base}/studies/${studyId}/comparison?split=${split}`)).json();
      setComparison({ split, data });
      const keys = Object.keys(data.resource_changes ?? {});
      setActiveDiffKey(keys[0] ?? '');
    } catch (e) {
      onError(e);
    }
  }

  async function start() {
    setBusy(true);
    try {
      const result = await (await api(base + '/studies', post({
        suite_id: suiteId,
        revision: doc.revision,
        mock,
        proposer_binding: proposer || null,
        config: {
          method,
          allowed_resources: targetPath ? scopedAllowed : allowed,
          ...(targetPath ? { target: { node: targetPath, modules: [module] } } : {}),
          goal: { score: targetScore === '' ? null : Number(targetScore), patience: patience === '' ? null : Number(patience) },
          gate: { min_gain: minGain, min_samples: minSamples },
          options: JSON.parse(optionsText),
          ...(structured ? { search_space: JSON.parse(spaceText) } : guided ? { search_space: searchSpace } : {}),
          rounds,
          population_size: population,
          instruction_candidates: instructionPool,
          demo_candidates: demoPool,
          max_demos: maxDemos,
          demo_threshold: demoThreshold,
          max_metric_calls: 30,
          budget: {
            max_evaluations: maxEval,
            max_model_calls: maxCalls,
            max_total_tokens: maxTokens,
            max_seconds: maxSeconds,
            max_candidates: maxCandidates,
            proposal_output_tokens: 4096,
          },
        },
      }))).json();
      setActiveId(result.id);
      setConfigOpen(false);
      await refresh();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  }

  const isBudgetExhausted = Boolean(
    selected && (
      selected.status === 'budget_exhausted' ||
      selected.result?.search_status === 'budget_exhausted' ||
      selected.result?.method?.status === 'budget_exhausted'
    )
  );
  const selectedBaseVersion = selected?.result?.base_version || selected?.base_version;
  const isUnchanged = Boolean(
    selected?.result && (
      selected.result.candidate_changed === false ||
      (selectedBaseVersion && selected.result.selected_version === selectedBaseVersion) ||
      comparison?.data.candidate_changed === false
    )
  );
  const releaseGain = typeof selected?.result?.gate.gain === 'number'
    ? selected.result.gate.gain
    : (kpi ? kpi.selected - kpi.baseline : 0);
  const isTied = Boolean(selected?.result && !isUnchanged && releaseGain <= 1e-6);
  const canAdopt = Boolean(
    selected?.result &&
    selected.status === 'completed' &&
    selected.result.gate.passed &&
    !isUnchanged &&
    !isTied
  );
  const isAdoptedActive = Boolean(
    selected?.result &&
    !isUnchanged &&
    release.version_id === selected.result.selected_version
  );

  async function adoptSelected(study: Study) {
    if (!canAdopt) return;
    setAdopting(true);
    setAdoptNotice('');
    try {
      let currentRev = release.revision;
      if (!release.version_id && currentRev === 0) {
        const init = await (await api(base + '/release/initial', post({ revision: doc.revision, release_revision: 0 }))).json();
        currentRev = init.revision ?? 1;
      }
      await api(base + '/release', post({ study_id: study.id, release_revision: currentRev }));
      await refresh();
      setAdoptNotice(say(lang, '已采纳并设为当前发布版本，可直接运行或导出验证。', 'Adopted as active release. Run or export it directly below.'));
    } catch (e) {
      onError(e);
    } finally {
      setAdopting(false);
    }
  }

  const canStart = !(
    busy || dirty || !suiteId || !scopeReady ||
    (!targetPath && !allowed.length && !structured) ||
    (!!targetPath && !guided && !(module === 'prompt' && typeof targetNode?.instructions === 'string') && !scopedAllowed.length)
  );

  const targetDisplay = targetPath
    ? (nodes.find(n => n.path === targetPath)?.label ?? targetPath.split('/').pop())
    : (selected?.config.target?.node?.split('/').pop() || say(lang, '整个应用', 'Application'));
  const moduleDisplay = targetPath ? module : (selected?.config.target?.modules?.[0] || 'prompt');

  const diffEntries = Object.entries(comparison?.data.resource_changes ?? {});
  const currentDiffEntry = diffEntries.find(([name]) => name === activeDiffKey) ?? diffEntries[0];
  const currentDiffRows = useMemo(
    () => (currentDiffEntry ? diffLines(currentDiffEntry[1].before, currentDiffEntry[1].after) : []),
    [currentDiffEntry]
  );
  const diffAdds = currentDiffRows.filter(r => r.kind === 'add').length;
  const diffDels = currentDiffRows.filter(r => r.kind === 'del').length;

  return (
    <section className="panel evolution-panel opt-workbench">
      {/* ==================== COMPACT SINGLE-ROW OPTIMIZATION TOOLBAR ==================== */}
      <div className="opt-toolbar">
        <div className="opt-target">
          <button type="button" className="target-chip" onClick={() => setConfigOpen(v => !v)}>
            <Icon name="spark" size={13} />
            <span>{targetDisplay}</span>
            <span className="target-sep">·</span>
            <span className="target-mod">{moduleDisplay}</span>
          </button>
          {suite ? (
            <span className="meta-pill">
              {`${suite.suite.id} · ${suiteTotal} ${say(lang, '条', 'tasks')}`}
            </span>
          ) : presets.length > 0 ? (
            <button
              type="button"
              className="opt-preset-btn"
              disabled={loadingPreset || busy}
              onClick={() => void importPresetSuite(presets[0])}
            >
              <Icon name="download" size={12} />
              <span>{loadingPreset ? say(lang, '载入中…', 'Loading…') : say(lang, '载入预置评测集', 'Load preset suite')}</span>
            </button>
          ) : (
            <span className="meta-pill">{say(lang, '未选评测集', 'No suite')}</span>
          )}
        </div>

        <div className="strat-group" role="group" aria-label={say(lang, '推荐策略', 'Recommended strategies')}>
          {STRATEGY_PRESETS.map(preset => {
            const disabled = (guided || structured) && !preset.structured;
            return (
              <button
                key={preset.key}
                type="button"
                disabled={disabled}
                className={`strat-item${method === preset.key ? ' active' : ''}`}
                title={preset.tag}
                onClick={() => setMethod(preset.key)}
              >
                {say(lang, preset.zh, preset.en)}
              </button>
            );
          })}
        </div>

        <div className="opt-toolbar-actions">
          <button
            type="button"
            className={`opt-config-toggle${configOpen ? ' is-open' : ''}`}
            aria-expanded={configOpen}
            aria-controls="opt-config-drawer"
            onClick={() => setConfigOpen(v => !v)}
          >
            <Icon name="settings" size={13} />
            <span>{say(lang, '配置', 'Configure')}</span>
            <Icon name="chevronDown" size={13} />
          </button>
          <button className="primary" disabled={!canStart} onClick={start}>
            <Icon name="spark" size={13} />
            {say(lang, '开始自进化', 'Start improvement')}
          </button>
        </div>
      </div>

      {dirty && <p className="inline-warn">{say(lang, '先保存当前修改后再运行优化。', 'Save your edits before starting optimization.')}</p>}

      {/* ==================== COLLAPSIBLE CONFIGURATION DRAWER ==================== */}
      {configOpen && (
        <div id="opt-config-drawer" className="opt-config-drawer">
          <div className="opt-config-grid">
            <article className="opt-config-col">
              <h4><span className="step-number">01</span>{say(lang, '优化目标', 'Target')}</h4>
              <div className="evolution-fields">
                <label>
                  {say(lang, '智能体节点', 'Agent node')}
                  <select aria-label="Evolution target node" value={targetPath} onChange={e => chooseTarget(e.target.value)}>
                    <option value="">{say(lang, '应用资源', 'Application resources')}</option>
                    {nodes.map(item => <option key={item.path} value={item.path}>{item.label}</option>)}
                  </select>
                </label>
                {targetPath && (
                  <label>
                    {say(lang, '优化模块', 'Module')}
                    <select aria-label="Evolution target module" value={module} onChange={e => chooseTarget(targetPath, e.target.value)}>
                      {(targetNode?.type === 'code' ? ['code'] : targetNode?.type === 'model' ? ['prompt', 'skill', 'model', 'code'] : ['prompt', 'skill', 'harness', 'memory', 'model', 'code']).map(value => (
                        <option key={value} value={value}>
                          {({ prompt: 'Prompt', skill: 'Skills', harness: 'Harness', memory: say(lang, '记忆策略', 'Memory policy'), model: say(lang, '模型路由', 'Model routing'), code: say(lang, '代码 / 校验', 'Code / validator') })[value]}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {guided && !structured && scopeReady && module !== 'model' && (
                <div className="evolution-fields">
                  <label>
                    {say(lang, '搜索参数', 'Parameter')}
                    <select aria-label="Evolution parameter" value={field} onChange={e => {
                      setField(e.target.value);
                      setLower(e.target.value.includes('chars') ? 1000 : e.target.value.includes('tokens') ? 512 : 1);
                      setUpper(e.target.value.includes('chars') ? 8000 : e.target.value.includes('tokens') ? 4096 : e.target.value === 'max_output_retries' ? 3 : 12);
                    }}>
                      {(module === 'memory' ? ['limit', 'max_chars'] : ['max_tool_rounds', 'max_output_tokens', 'max_tool_result_chars', 'tool_limit', 'max_output_retries']).map(value => <option key={value}>{value}</option>)}
                    </select>
                  </label>
                  <label>{say(lang, '最小值', 'Minimum')}<input aria-label="Evolution parameter minimum" type="number" value={lower} onChange={e => setLower(Number(e.target.value))} /></label>
                  <label>{say(lang, '最大值', 'Maximum')}<input aria-label="Evolution parameter maximum" type="number" value={upper} onChange={e => setUpper(Number(e.target.value))} /></label>
                </div>
              )}

              {!scopeReady && <p className="inline-warn">{say(lang, '请先在节点“运行”设置中启用 Harness 与记忆策略。', 'Enable this node’s harness and memory policy in Runtime settings first.')}</p>}

              {!guided && (
                <div className="resource-choices">
                  {Object.keys(doc.spec.resources)
                    .filter(name => (!targetPath ? true : nodeResources.includes(name)))
                    .map(name => (
                      <label className="check" key={name}>
                        <input
                          type="checkbox"
                          disabled={!available.includes(name)}
                          checked={allowed.includes(name)}
                          onChange={e => setAllowed(e.target.checked ? [...allowed, name] : allowed.filter(x => x !== name))}
                        />
                        <span>{name}<small>{doc.spec.resources[name].role}</small></span>
                      </label>
                    ))}
                  {targetPath && nodeResources.length === 0 && (
                    <p className="hint">
                      {module === 'prompt' && typeof targetNode?.instructions === 'string'
                        ? say(lang, '该节点使用内联提示词，可直接优化。', 'Uses inline prompt; ready to optimize.')
                        : say(lang, '该节点在此模块下暂无可编辑资源。', 'No editable resources bound to this node for this module.')}
                    </p>
                  )}
                </div>
              )}
            </article>

            <article className="opt-config-col">
              <h4><span className="step-number">02</span>{say(lang, '评测任务集', 'Evaluation suite')}</h4>
              <div className="suite-row">
                <select aria-label="Evaluation suite" value={suiteId} onChange={e => setSuiteId(e.target.value)}>
                  <option value="">{say(lang, '选择评测集…', 'Select suite…')}</option>
                  {suites.map(item => {
                    const count = item.suite.search.length + item.suite.selection.length + item.suite.release.length + item.suite.test.length;
                    return <option key={item.suite_id} value={item.suite_id}>{item.suite.id} ({count})</option>;
                  })}
                </select>
                {suite && <span className="meta-chip">{suiteTotal} {say(lang, '条任务', 'tasks')}</span>}
              </div>

              {presets.length > 0 && (
                <div className="opt-preset-strip">
                  {presets.map(preset => (
                    <button
                      key={preset.id}
                      type="button"
                      className="opt-preset-btn"
                      disabled={loadingPreset || busy}
                      title={preset.description || preset.id}
                      onClick={() => void importPresetSuite(preset)}
                    >
                      <Icon name="download" size={12} />
                      <span>
                        {say(lang, `载入预置：${preset.id}`, `Load preset: ${preset.id}`)}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {suiteTargetNode(suite?.suite.metric) && (
                <p className="hint opt-scope-note">
                  {say(
                    lang,
                    `当前评测集仅评估上游节点 ${suiteTargetNode(suite?.suite.metric)}（自动跳过下游写工具）`,
                    `Evaluates upstream node ${suiteTargetNode(suite?.suite.metric)} only (skips downstream write tools).`
                  )}
                </p>
              )}

              <details open={!suites.length}>
                <summary>{say(lang, '从任务输入创建 · LLM 评委', 'Create from task inputs · LLM judge')}</summary>
                <div className="evolution-fields">
                  <label>{say(lang, '名称', 'Name')}<input aria-label="Task suite name" value={suiteName} onChange={e => setSuiteName(e.target.value)} /></label>
                  <label>{say(lang, '评委输出上限', 'Judge output token limit')}<input aria-label="Judge output token limit" type="number" min={128} max={8192} value={judgeTokens} onChange={e => setJudgeTokens(Number(e.target.value))} /></label>
                </div>
                {targetPath && /^\/graph\/nodes\/[^/]+$/.test(targetPath) && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={scopeInputsToNode}
                      onChange={e => setScopeInputsToNode(e.target.checked)}
                    />
                    {say(
                      lang,
                      `仅评估当前节点 ${targetPath.split('/').pop()}（跳过下游写工具）`,
                      `Evaluate ${targetPath.split('/').pop()} only (skip downstream write tools)`
                    )}
                  </label>
                )}
                <label>{say(lang, '任务输入 JSON（至少 4 条）', 'Task inputs JSON')}<textarea aria-label="Task inputs JSON" value={taskInputs} onChange={e => setTaskInputs(e.target.value)} /></label>
                <label>{say(lang, '评分标准（可选）', 'Rubric (optional)')}<textarea aria-label="Judge rubric" value={rubric} onChange={e => setRubric(e.target.value)} placeholder={say(lang, '任务完成度、约束遵守与可用性', 'Task completion, constraints and usability')} /></label>
                <button onClick={async () => {
                  try {
                    const topNode = scopeInputsToNode && targetPath && /^\/graph\/nodes\/[^/]+$/.test(targetPath)
                      ? `graph/${targetPath.split('/').pop()}`
                      : undefined;
                    const response = await (await api(base + '/suites/from-inputs', post({
                      inputs: JSON.parse(taskInputs),
                      name: suiteName,
                      rubric,
                      judge_max_output_tokens: judgeTokens,
                      ...(topNode ? { target_node: topNode } : {}),
                    }))).json();
                    setSuiteId(response.suite_id);
                    await refresh();
                  } catch (e) { onError(e); }
                }}>{say(lang, '创建任务集', 'Create task suite')}</button>
              </details>

              <details>
                <summary>{say(lang, '导入 EvalSuite JSON', 'Import EvalSuite JSON')}</summary>
                <textarea className="suite-editor" aria-label="Evaluation suite JSON" value={suiteText} onChange={e => setSuiteText(e.target.value)} />
                <button onClick={async () => {
                  try {
                    const response = await (await api(base + '/suites', post(JSON.parse(suiteText)))).json();
                    setSuiteId(response.suite_id);
                    await refresh();
                  } catch (e) { onError(e); }
                }}>{say(lang, '保存任务集', 'Save suite')}</button>
              </details>
            </article>

            <article className="opt-config-col">
              <h4><span className="step-number">03</span>{say(lang, '算法与预算', 'Strategy & budget')}</h4>
              <div className="evolution-fields">
                <label>
                  {say(lang, '全部算法（23 种）', 'All strategies')}
                  <select aria-label="Evolution method" value={method} onChange={e => setMethod(e.target.value)}>
                    {Object.entries(methods).map(([key, info]) => (
                      <option disabled={(guided || structured) && !STRUCTURED_METHODS.includes(key)} value={key} key={key}>
                        {info.name} · {info.family}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {say(lang, '运行模式', 'Run mode')}
                  <select aria-label="Improvement model mode" value={mock ? 'mock' : 'live'} onChange={e => setMock(e.target.value === 'mock')}>
                    <option value="mock">{say(lang, 'Mock 模型', 'Mock model')}</option>
                    <option value="live">{say(lang, '真实模型', 'Live model')}</option>
                  </select>
                </label>
                <label>
                  {say(lang, '提出改动的模型', 'Evolution model')}
                  <select aria-label="Evolution proposer" value={proposer} onChange={e => setProposer(e.target.value)}>
                    <option value="">{say(lang, '使用应用默认模型', 'Application default')}</option>
                    {proposerBindings.map(({ binding, aliases }) => (
                      <option key={binding} value={binding}>
                        {aliases.length === 1 && aliases[0] === binding ? binding : `${binding} (${aliases.join(', ')})`}
                      </option>
                    ))}
                  </select>
                </label>
                <label>{say(lang, '最多轮次', 'Maximum rounds')}<input aria-label="Search rounds" type="number" min={1} max={100} value={rounds} onChange={e => setRounds(Number(e.target.value))} /></label>
                <label>{say(lang, '目标分数（0–1）', 'Target score (0–1)')}<input aria-label="Evolution target score" type="number" min={0} max={1} step={0.01} placeholder={say(lang, '可选', 'Optional')} value={targetScore} onChange={e => setTargetScore(e.target.value)} /></label>
                <label>{say(lang, '无提升早停', 'Stop after unimproved')}<input aria-label="Evolution patience" type="number" min={1} max={100} placeholder={say(lang, '可选', 'Optional')} value={patience} onChange={e => setPatience(e.target.value)} /></label>
              </div>

              {method === 'mipro' && (
                <div className="evolution-fields">
                  {[
                    [say(lang, '每资源指令候选', 'Instructions per resource'), instructionPool, setInstructionPool, 2, 16, 1],
                    [say(lang, '示范组合数', 'Demonstration sets'), demoPool, setDemoPool, 1, 16, 1],
                    [say(lang, '每资源最多示范', 'Examples per resource'), maxDemos, setMaxDemos, 0, 8, 1],
                    [say(lang, '示范最低分', 'Demonstration score threshold'), demoThreshold, setDemoThreshold, 0, 1, 0.05],
                  ].map(([label, value, set, min, max, step]) => (
                    <label key={String(label)}>
                      {String(label)}
                      <input aria-label={String(label)} type="number" min={Number(min)} max={Number(max)} step={Number(step)} value={Number(value)} onChange={e => (set as (n: number) => void)(Number(e.target.value))} />
                    </label>
                  ))}
                </div>
              )}

              {(method.startsWith('evoprompt') || method === 'promptbreeder') && (
                <label>{say(lang, '种群大小', 'Population size')}<input aria-label="Population size" type="number" min={4} max={32} value={population} onChange={e => setPopulation(Number(e.target.value))} /></label>
              )}

              <div className="advanced-toggles">
                <details className="advanced-settings">
                  <summary>{say(lang, '搜索空间与算法参数', 'Search space and method settings')}</summary>
                  <label className="check">
                    <input
                      aria-label="Structured search"
                      type="checkbox"
                      checked={structured}
                      onChange={e => {
                        setStructured(e.target.checked);
                        if (e.target.checked) {
                          if (guided) setSpaceText(json(searchSpace));
                          if (!STRUCTURED_METHODS.includes(method)) setMethod('opro');
                        }
                      }}
                    />
                    {say(lang, '优化节点配置、模型路由或流程', 'Search node settings, model routing or topology')}
                  </label>
                  {structured && (
                    <>
                      <textarea aria-label="Search space JSON" value={spaceText} onChange={e => setSpaceText(e.target.value)} />
                      <button onClick={() => {
                        const first = Object.entries(doc.spec.graph.nodes).find(([, n]) => n.type === 'agent' || n.type === 'model');
                        if (first) setSpaceText(json({ fields: { [`/graph/nodes/${first[0]}/model`]: { kind: 'choice', choices: Object.keys(doc.spec.models) } }, modules: {} }));
                      }}>{say(lang, '填充模型路由示例', 'Add model routing example')}</button>
                    </>
                  )}
                  <label>{say(lang, '算法参数 JSON', 'Method options JSON')}<textarea aria-label="Method options JSON" value={optionsText} onChange={e => setOptionsText(e.target.value)} /></label>
                </details>

                <details>
                  <summary>{say(lang, '预算与采纳条件', 'Budget and adoption criteria')}</summary>
                  <div className="budget-grid">
                    {[
                      [say(lang, '样本评测上限', 'Evaluation cap'), maxEval, setMaxEval],
                      [say(lang, '模型调用上限', 'Model call cap'), maxCalls, setMaxCalls],
                      [say(lang, '总 token 上限', 'Token cap'), maxTokens, setMaxTokens],
                      [say(lang, '候选上限', 'Candidate cap'), maxCandidates, setMaxCandidates],
                      [say(lang, '最长时间（秒）', 'Time limit (seconds)'), maxSeconds, setMaxSeconds],
                    ].map(([label, value, set]) => (
                      <label key={String(label)}>
                        {String(label)}
                        <input type="number" aria-label={String(label)} min="1" value={Number(value)} onChange={e => (set as (n: number) => void)(Number(e.target.value))} />
                      </label>
                    ))}
                  </div>
                  <div className="evolution-fields">
                    <label>{say(lang, '验证最低增益', 'Minimum validation gain')}<input aria-label="Minimum validation gain" type="number" min={0} max={1} step={0.01} value={minGain} onChange={e => setMinGain(Number(e.target.value))} /></label>
                    <label>{say(lang, '验证样本下限', 'Minimum validation samples')}<input aria-label="Minimum validation samples" type="number" min={1} value={minSamples} onChange={e => setMinSamples(Number(e.target.value))} /></label>
                  </div>
                </details>
              </div>
            </article>
          </div>
        </div>
      )}

      {/* ==================== 80% FIRST-SCREEN TWO-COLUMN RESULTS WORKBENCH ==================== */}
      {!!studies.length && selected ? (
        <div className="opt-results-shell">
          <div className="history-list opt-study-strip" aria-label={say(lang, '优化记录', 'Optimization runs')}>
            {studies.map(item => {
              const s = primaryScores(item);
              const delta = s ? s.selected - s.baseline : 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={selected?.id === item.id ? 'selected' : ''}
                  onClick={() => setActiveId(item.id)}
                >
                  <span className={`study-dot status-${item.status}`} />
                  <strong>{methods[item.config.method]?.name ?? item.config.method}</strong>
                  <span className="study-strip-status">{item.status}</span>
                  {s && (
                    <small className={delta > 0 ? 'is-gain' : ''}>
                      {s.baseline.toFixed(2)} → {s.selected.toFixed(2)}
                    </small>
                  )}
                </button>
              );
            })}
          </div>

          {selected.error && <p className="inline-warn">{selected.error}</p>}

          <div className="opt-grid">
            {/* LEFT COLUMN: SCORE TRAJECTORY + SAMPLE OUTPUT COMPARISON */}
            <div className="opt-col">
              <article className="card opt-card">
                <div className="opt-card-head">
                  <div className="opt-card-title-row">
                    <h3>{say(lang, '验证得分演进', 'Score trajectory')}</h3>
                    <span className={`status-badge status-${selected.status}`}>{selected.status}</span>
                    {['queued', 'running'].includes(selected.status) && (
                      <button type="button" className="opt-cancel-btn" onClick={() => api(`${base}/studies/${selected.id}/cancel`, post()).then(refresh).catch(onError)}>
                        {say(lang, '取消', 'Cancel')}
                      </button>
                    )}
                  </div>
                  {kpi && (
                    <div className="score-kpi">
                      <span className="score-val score-old">{kpi.baseline.toFixed(2)}</span>
                      <span className="score-arrow">→</span>
                      <span className="score-val">{kpi.selected.toFixed(2)}</span>
                      <span className={`score-delta${kpi.selected - kpi.baseline > 0 ? ' is-positive' : ''}`}>
                        {kpi.selected - kpi.baseline >= 0 ? '+' : ''}{(kpi.selected - kpi.baseline).toFixed(2)}
                      </span>
                    </div>
                  )}
                </div>

                {selected.result ? (
                  <>
                    <ScoreTrajectoryChart study={selected} studies={studies} lang={lang} />
                    <div className="opt-split-bar">
                      {isBudgetExhausted && isUnchanged ? (
                        <span className="gate-pill is-warn">
                          <span className="step-dot step-waiting_input" />
                          {say(lang, '预算耗尽 · 未找到更优候选', 'Budget exhausted · baseline retained')}
                        </span>
                      ) : isUnchanged ? (
                        <span className="gate-pill is-neutral">
                          <span className="step-dot step-skipped" />
                          {say(lang, '未找到更优候选 · 保留基线', 'No better candidate · baseline retained')}
                        </span>
                      ) : isTied ? (
                        <span className="gate-pill is-neutral">
                          <span className="step-dot step-skipped" />
                          {say(lang, '得分持平 · 无需采纳', 'Score tied · no gain')}
                        </span>
                      ) : (
                        <span className={`gate-pill${selected.result.gate.passed ? ' is-passed' : ' is-warn'}`}>
                          <span className={`step-dot ${selected.result.gate.passed ? 'step-succeeded' : 'step-waiting_input'}`} />
                          {selected.result.gate.passed ? say(lang, '验证通过', 'Validation passed') : say(lang, '验证未通过', 'Validation not passed')}
                        </span>
                      )}
                      {isBudgetExhausted && !isUnchanged && (
                        <span className="meta-pill opt-budget-warn">
                          {say(lang, '搜索预算已用尽', 'Search budget exhausted')}
                        </span>
                      )}
                      {selected.result.method.stop_reason && (
                        <span className="meta-pill">
                          {({
                            target_score: say(lang, '已达目标分数', 'Target score reached'),
                            patience: say(lang, '已达早停轮次', 'Patience reached'),
                            no_improvement: say(lang, '无进一步提升', 'No further improvement'),
                          })[selected.result.method.stop_reason] ?? selected.result.method.stop_reason}
                        </span>
                      )}
                      {Object.entries(selected.result.reports).map(([split, group]) => (
                        <span className="opt-split-chip" key={split}>
                          {split}: {(group.baseline?.score ?? 0).toFixed(2)} → <strong>{(group.selected?.score ?? 0).toFixed(2)}</strong>
                        </span>
                      ))}
                    </div>
                    {isBudgetExhausted && (
                      <p className="hint opt-gate-reason">
                        {say(
                          lang,
                          '搜索在达到模型调用或评测上限前提前停止，可在“配置 → 预算与采纳条件”调高上限后重试。',
                          'Search stopped early after reaching the model call or evaluation cap. Raise the budget in Configure and retry.'
                        )}
                      </p>
                    )}
                    {!selected.result.gate.passed && selected.result.gate.reasons?.length > 0 && (
                      <p className="hint opt-gate-reason">{selected.result.gate.reasons.join(' · ')}</p>
                    )}
                  </>
                ) : (selected.events ?? []).some(e => e.type === 'evaluation.completed') ? (
                  <>
                    <ScoreTrajectoryChart study={selected} studies={studies} lang={lang} />
                    <p className="hint">
                      {say(
                        lang,
                        `已完成 ${(selected.events ?? []).filter(e => e.type === 'evaluation.completed').length} 次评估，正在持续搜索更高分候选…`,
                        `${(selected.events ?? []).filter(e => e.type === 'evaluation.completed').length} evaluations recorded; continuing search…`
                      )}
                    </p>
                  </>
                ) : (
                  <p className="hint">{say(lang, '正在评估候选版本…', 'Evaluating candidates…')}</p>
                )}
              </article>

              <article className="card opt-card opt-samples-card">
                <div className="opt-card-head">
                  <div className="opt-card-title-row">
                    <h3>{say(lang, '样本输出对照', 'Sample comparison')}</h3>
                    {comparison && <span className="meta-pill">{comparison.data.cases.length} {say(lang, '条', 'cases')}</span>}
                  </div>
                  <div className="opt-split-switch">
                    {selected.result?.reports.release?.baseline && (
                      <button
                        type="button"
                        className={comparison?.split === 'release' ? 'active' : ''}
                        onClick={() => loadSplitComparison(selected.id, 'release')}
                      >
                        {say(lang, '验证集', 'Release')}
                      </button>
                    )}
                    {selected.result?.reports.test?.baseline && (
                      <button
                        type="button"
                        className={comparison?.split === 'test' ? 'active' : ''}
                        onClick={() => loadSplitComparison(selected.id, 'test')}
                      >
                        {say(lang, '测试集', 'Test')}
                      </button>
                    )}
                  </div>
                </div>

                {comparison && comparison.data.cases.length > 0 ? (
                  <div className="opt-cases-list">
                    {comparison.data.cases.map((item, idx) => {
                      const evolvedWins = item.evolved.score > item.baseline.score;
                      const baseMedia = mediaAssets(item.baseline.output);
                      const evolvedMedia = mediaAssets(item.evolved.output);
                      return (
                        <div className="comparison-case" key={idx}>
                          <div className="case-input-line" title={formatCompactValue(item.input)}>
                            <span className="case-index">#{idx + 1}</span>
                            <code>{formatCompactValue(item.input)}</code>
                          </div>
                          <div className="sample-pair">
                            <div className="sample-col">
                              <div className="sample-top">
                                <span>{say(lang, '基线输出', 'Baseline')}</span>
                                <span className="sample-score">{item.baseline.score.toFixed(2)}</span>
                              </div>
                              {baseMedia.length > 0
                                ? <OutputMediaStage value={item.baseline.output} lang={lang} />
                                : <pre className="sample-body">{formatCompactValue(item.baseline.output)}</pre>}
                            </div>
                            <div className={`sample-col${evolvedWins ? ' win' : ''}`}>
                              <div className="sample-top">
                                <span>{say(lang, '优化后', 'Evolved')}</span>
                                <span className="sample-score">{item.evolved.score.toFixed(2)}</span>
                              </div>
                              {evolvedMedia.length > 0
                                ? <OutputMediaStage value={item.evolved.output} lang={lang} />
                                : <pre className="sample-body">{formatCompactValue(item.evolved.output)}</pre>}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="hint">{say(lang, '完成验证后自动展示基线与候选的逐样本输出对比。', 'Per-sample baseline vs evolved outputs appear here once validation completes.')}</p>
                )}
              </article>
            </div>

            {/* RIGHT COLUMN: DEFAULT-EXPANDED EDITORIAL RED/GREEN PROMPT & SKILL DIFF + ADOPT */}
            <div className="opt-col">
              <article className="card opt-card opt-diff-card">
                <div className="opt-card-head">
                  <div className="opt-card-title-row">
                    <h3>{say(lang, '提示词与技能改动', 'Prompt & skill diff')}</h3>
                    {currentDiffEntry && (
                      <span className="diff-counts">
                        <span className="diff-add-count">+{diffAdds}</span>
                        <span className="diff-del-count">−{diffDels}</span>
                      </span>
                    )}
                  </div>
                  {diffEntries.length > 0 && (
                    <div className="diff-file-tabs">
                      {diffEntries.map(([name, change]) => (
                        <button
                          key={name}
                          type="button"
                          className={currentDiffEntry?.[0] === name ? 'active' : ''}
                          onClick={() => setActiveDiffKey(name)}
                        >
                          {name} <small>{change.role}</small>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {currentDiffEntry ? (
                  <div className="diff-box" role="region" aria-label={say(lang, '文本改动差异', 'Resource diff')}>
                    {currentDiffRows.map((row, idx) => (
                      <div className={`dline ${row.kind}`} key={idx}>
                        <span className="dln">{row.line}</span>
                        <span className="dsign">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}</span>
                        <span className="dtext">{row.text || ' '}</span>
                      </div>
                    ))}
                  </div>
                ) : comparison?.data.spec_diff ? (
                  <pre className="diff-box diff-raw">{comparison.data.spec_diff}</pre>
                ) : (
                  <div className="opt-diff-empty">
                    <p className="hint">
                      {comparison
                        ? say(lang, '本次优化未改动提示词文本，已保留基线版本。', 'No prompt edits were applied; the baseline version was retained.')
                        : say(lang, '运行完成后自动展开逐行红绿改动对比。', 'Line-by-line prompt and skill diffs expand here automatically once validation finishes.')}
                    </p>
                  </div>
                )}

                {selected.result && (
                  <div className="opt-diff-footer">
                    <div className="opt-usage-meta">
                      <span>{selected.usage.model_calls ?? 0} {say(lang, '次调用', 'calls')}</span>
                      <span>·</span>
                      <span>{(selected.usage.input_tokens ?? 0) + (selected.usage.output_tokens ?? 0)} {say(lang, 'tokens', 'tokens')}</span>
                      <span>·</span>
                      <span>{selected.usage.evaluations ?? 0} {say(lang, '次评测', 'evals')}</span>
                    </div>
                    <div className="opt-adopt-actions">
                      {isAdoptedActive ? (
                        <span className="adopted-badge"><Icon name="checkCircle" size={14} />{say(lang, '当前线上版本', 'Active release')}</span>
                      ) : (
                        <button
                          type="button"
                          className="primary"
                          disabled={adopting || !canAdopt}
                          title={
                            isBudgetExhausted && isUnchanged
                              ? say(lang, '预算耗尽且未找到更优候选', 'Budget exhausted without a better candidate')
                              : isUnchanged
                                ? say(lang, '未找到更优候选，已保留基线版本', 'No better candidate found; baseline retained')
                                : isTied
                                  ? say(lang, '得分与基线持平，无需采纳', 'Score tied with baseline')
                                  : undefined
                          }
                          onClick={() => adoptSelected(selected)}
                        >
                          <Icon name="checkCircle" size={14} />
                          {say(lang, '采纳此版本', 'Adopt version')}
                        </button>
                      )}
                    </div>
                  </div>
                )}
                {selected.result && (isAdoptedActive || adoptNotice) && (
                  <div className="opt-post-adopt-bar" role="status">
                    <span className="opt-post-adopt-text">
                      <Icon name="checkCircle" size={14} />
                      {adoptNotice || say(lang, '该版本已生效为当前发布版本，可直接运行或导出。', 'This version is live as the active release. Run or export it directly.')}
                    </span>
                    <div className="opt-post-adopt-btns">
                      {onRunRelease && (
                        <button
                          type="button"
                          className="primary"
                          onClick={() => onRunRelease(selected.result!.selected_version)}
                        >
                          <Icon name="play" size={12} />
                          {say(lang, '用已采纳版本运行', 'Run active release')}
                        </button>
                      )}
                      {onExportRelease && (
                        <button
                          type="button"
                          onClick={() => onExportRelease(selected.result!.selected_version)}
                        >
                          <Icon name="download" size={12} />
                          {say(lang, '导出已采纳版本', 'Export release')}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </article>

              {selected.result && (
                <details className="opt-record-details">
                  <summary>{say(lang, '完整评测记录', 'Complete study record')}</summary>
                  <pre className="json-block">{json(selected.result)}</pre>
                </details>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="opt-empty-stage">
          <div className="opt-empty-card">
            <span className="empty-symbol"><Icon name="chart" size={20} /></span>
            <h3>{say(lang, '准备开始单节点自进化', 'Ready to optimize')}</h3>
            <p>{say(lang, '选择要优化的节点与评测集，对比验证得分曲线与提示词红绿改动后再采纳版本。', 'Choose a target node and evaluation suite, inspect score trajectories and line-by-line diffs, then adopt the verified candidate.')}</p>
            <div className="opt-empty-actions">
              {presets.length > 0 && !suites.length && (
                <button
                  type="button"
                  className="primary"
                  disabled={loadingPreset || busy}
                  onClick={() => void importPresetSuite(presets[0])}
                >
                  <Icon name="download" size={13} />
                  {loadingPreset
                    ? say(lang, '载入中…', 'Loading…')
                    : say(lang, `一键载入预置评测集（${presets[0].id}）`, `Load preset suite (${presets[0].id})`)}
                </button>
              )}
              <button type="button" onClick={() => setConfigOpen(true)}>
                <Icon name="settings" size={13} />
                {say(lang, '配置目标与评测集', 'Configure target & suite')}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

import { test, expect } from '@playwright/test';
import { openImproveConfig, openView } from './studio-nav';

test('universal inspect tab shows run overview, structured tables, and stays on inspect across canvas nodes', async ({ page, request }) => {
  const id = 'universal-inspect-' + Date.now().toString(36);
  const actions = [
    { task: 'Ship node inspector', owner: 'Alice', due: 'Friday' },
    { task: 'Record open-day demo', owner: 'Bob', due: 'Monday' },
  ];
  const spec = {
    spec_version: '0.3',
    id,
    input_schema: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] },
    output_schema: { type: 'object' },
    models: { main: { binding: 'main', requires: ['text'] } },
    tools: {},
    resources: {},
    graph: {
      entry: 'prepare',
      nodes: {
        prepare: {
          type: 'transform',
          inputs: {
            topic: { ref: 'input.topic' },
            notes: { value: '## Summary\n- Ready for review\n- All tests green' },
            actions: { value: actions },
          },
          output_schema: { type: 'object' },
        },
        summarize: {
          type: 'model',
          model: 'main',
          instructions: 'Write a short follow-up from the prepared meeting actions.',
          inputs: {
            topic: { ref: 'nodes.prepare.output.topic' },
            notes: { ref: 'nodes.prepare.output.notes' },
          },
          output_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
        },
      },
      edges: [{ source: 'prepare', target: 'summarize' }],
      output: {
        notes: { ref: 'nodes.prepare.output.notes' },
        actions: { ref: 'nodes.prepare.output.actions' },
        summary: { ref: 'nodes.summarize.output.text' },
      },
    },
  };
  expect((await request.post('/api/projects', { data: { spec } })).status()).toBe(201);

  await page.goto('/');
  await page.locator(`.project[title="${id}"]`).click();
  await expect(page.locator('.editor')).toHaveAttribute('aria-busy', 'false');

  await page.getByLabel('Run input', { exact: true }).fill(JSON.stringify({ topic: 'Q4 roadmap review' }));
  await page.getByRole('button', { name: '▷ Run', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('succeeded');

  // Canvas nodes display live execution badges.
  await expect(page.locator('.react-flow__node[data-id="prepare"] .node-run-pill.status-succeeded')).toBeVisible();
  await expect(page.locator('.react-flow__node[data-id="summarize"] .node-run-pill.status-succeeded')).toBeVisible();

  // Switch inspector to Inspect tab and verify Run overview: input -> timeline -> structured output table.
  await page.getByRole('tab', { name: 'Inspect', exact: true }).click();
  const inspectPanel = page.locator('.dbg-inspector');
  await expect(inspectPanel).toContainText('Overall input');
  await expect(inspectPanel).toContainText('Q4 roadmap review');
  await expect(inspectPanel.locator('.dbg-timeline-row')).toHaveCount(2);
  await expect(inspectPanel.locator('.out-table')).toContainText('Ship node inspector');
  await expect(inspectPanel.locator('.out-table')).toContainText('Alice');

  // Toggle raw JSON view on final output and back.
  const finalCard = inspectPanel.locator('.dbg-section-card').last();
  await finalCard.getByRole('button', { name: 'JSON', exact: true }).click();
  await expect(finalCard.locator('.out-raw-pre')).toContainText('"owner": "Alice"');
  await finalCard.getByRole('button', { name: 'Formatted', exact: true }).click();
  await expect(finalCard.locator('.out-table')).toBeVisible();

  // Option 1-A: clicking canvas nodes while on Inspect stays on Inspect and switches per-node I/O/Process.
  await page.locator('.react-flow__node[data-id="prepare"]').click();
  await expect(page.getByRole('tab', { name: 'Inspect', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(inspectPanel.locator('.dbg-node-title-line')).toContainText('prepare');
  await inspectPanel.getByRole('tab', { name: 'Input', exact: true }).click();
  await expect(inspectPanel).toContainText('Q4 roadmap review');
  await inspectPanel.getByRole('tab', { name: 'Output', exact: true }).click();
  await expect(inspectPanel.locator('.out-table')).toContainText('Record open-day demo');

  // Clicking the next canvas node switches smoothly to summarize and exposes its model trace & events.
  await page.locator('.react-flow__node[data-id="summarize"]').click();
  await expect(inspectPanel.locator('.dbg-node-title-line')).toContainText('summarize');
  await inspectPanel.getByRole('tab', { name: /Process/ }).click();
  await expect(inspectPanel).toContainText('Model & tool trace');
  await expect(inspectPanel).toContainText('Execution events');
  await expect(inspectPanel).toContainText('model.completed');
});

test('compound map node inspect lists nested children and drills into item details', async ({ page, request }) => {
  const id = 'map-inspect-' + Date.now().toString(36);
  const body = {
    entry: 'draft',
    nodes: {
      draft: {
        type: 'transform',
        inputs: { chapter: { ref: 'input.item' } },
        output_schema: { type: 'object' },
      },
    },
    edges: [],
    output: { chapter: { ref: 'nodes.draft.output.chapter' } },
  };
  const spec = {
    spec_version: '0.3',
    id,
    input_schema: { type: 'object' },
    output_schema: { type: 'object' },
    models: {},
    tools: {},
    resources: {},
    graph: {
      entry: 'chapters',
      nodes: {
        chapters: {
          type: 'map',
          items: { value: ['Chapter One', 'Chapter Two'] },
          body,
          inputs: {},
          output_schema: { type: 'object' },
        },
      },
      edges: [],
      output: { chapters: { ref: 'nodes.chapters.output' } },
    },
  };
  expect((await request.post('/api/projects', { data: { spec } })).status()).toBe(201);

  await page.goto('/');
  await page.locator(`.project[title="${id}"]`).click();
  await page.getByRole('button', { name: '▷ Run', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('succeeded');

  await page.getByRole('tab', { name: 'Inspect', exact: true }).click();
  await page.locator('.react-flow__node[data-id="chapters"]').click();
  const inspectPanel = page.locator('.dbg-inspector');
  await expect(inspectPanel.locator('.dbg-child-chip')).toHaveCount(2);
  await inspectPanel.locator('.dbg-child-chip').nth(1).click();
  await inspectPanel.getByRole('tab', { name: 'Input', exact: true }).click();
  await expect(inspectPanel).toContainText('Chapter Two');
  await inspectPanel.getByRole('button', { name: /Back to parent/ }).click();
  await expect(inspectPanel.locator('.dbg-child-chip')).toHaveCount(2);
});

test('evolution trajectory renders from study events and surfaces clickable canvas score badges', async ({ page, request }) => {
  const id = 'evo-curve-' + Date.now().toString(36);
  const spec = {
    spec_version: '0.3',
    id,
    input_schema: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] },
    output_schema: { type: 'object' },
    models: { main: { binding: 'main', requires: ['text'] } },
    tools: {},
    resources: { guide: { path: 'prompts/guide.md', role: 'prompt' } },
    graph: {
      entry: 'tutor',
      nodes: {
        tutor: {
          type: 'model',
          model: 'main',
          instructions: { resource: 'guide' },
          inputs: { question: { ref: 'input.question' } },
          output_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
        },
      },
      edges: [],
      output: { answer: { ref: 'nodes.tutor.output.text' } },
    },
  };
  expect((await request.post('/api/projects', {
    data: { spec, resources: { guide: 'Explain the concept concisely.' } },
  })).status()).toBe(201);
  expect((await request.post(`/api/projects/${id}/suites/from-inputs`, {
    data: {
      name: 'tutor-suite',
      inputs: [{ question: 'recursion' }, { question: 'graphs' }, { question: 'caching' }, { question: 'indexing' }],
    },
  })).status()).toBe(201);

  await page.goto('/');
  await page.locator(`.project[title="${id}"]`).click();
  await openView(page, 'Improve');
  await openImproveConfig(page);
  await page.getByLabel('Evolution target node').selectOption('/graph/nodes/tutor');
  await page.getByLabel('Search rounds', { exact: true }).fill('2');
  await page.getByText('Budget and adoption criteria', { exact: true }).click();
  await page.getByLabel('Minimum validation samples').fill('1');
  await page.getByRole('button', { name: 'Start improvement', exact: true }).click();
  await expect(page.locator('.opt-study-strip')).toContainText('completed', { timeout: 30000 });

  // Score trajectory chart renders from real study.events with best-so-far legend.
  await expect(page.locator('.evo-chart')).toBeVisible();
  await expect(page.locator('.evo-chart-legend')).toContainText('Best-so-far curve');
  expect(await page.locator('.evo-chart circle').count()).toBeGreaterThanOrEqual(2);

  // Switch back to Canvas: restrained score badges appear on HUD and the evolved node card.
  await openView(page, 'Canvas');
  const hudPill = page.locator('.canvas-evo-pill');
  const nodePill = page.locator('.react-flow__node[data-id="tutor"] .node-evo-pill');
  await expect(hudPill).toBeVisible();
  await expect(nodePill).toBeVisible();

  // Clicking the node score badge navigates straight back to the Improve workbench.
  await nodePill.click();
  await expect(page.locator('.opt-workbench')).toBeVisible();
  await expect(page.locator('.evo-chart')).toBeVisible();
});

test('inspect supports side-by-side media compare, loop take badge, signal pills, and inline human approval', async ({ page, request }) => {
  const id = 'inline-compare-gate-' + Date.now().toString(36);
  const pixelA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const pixelB = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const loopBody = {
    entry: 'check',
    nodes: {
      check: {
        type: 'transform',
        inputs: {
          accepted: { value: true },
          score: { value: 0.92 },
          frames: {
            value: [
              { uri: pixelA, media_type: 'image/png', label: '3D White-Box Previs' },
              { uri: pixelB, media_type: 'image/png', label: 'Calibrated Render' },
            ],
          },
        },
        output_schema: { type: 'object' },
      },
    },
    edges: [],
    output: {
      accepted: { ref: 'nodes.check.output.accepted' },
      score: { ref: 'nodes.check.output.score' },
      frames: { ref: 'nodes.check.output.frames' },
    },
  };
  const spec = {
    spec_version: '0.3',
    id,
    input_schema: { type: 'object', properties: { brief: { type: 'string' } }, required: ['brief'] },
    output_schema: { type: 'object' },
    models: {},
    tools: {},
    resources: {},
    graph: {
      entry: 'prod_loop',
      nodes: {
        prod_loop: {
          type: 'loop',
          max_iterations: 2,
          until: { left: { ref: 'input.accepted' }, op: 'truthy' },
          body: loopBody,
          inputs: { accepted: { value: false } },
          output_schema: { type: 'object' },
        },
        approve: {
          type: 'human',
          inputs: {
            frames: { ref: 'nodes.prod_loop.output.frames' },
            score: { ref: 'nodes.prod_loop.output.score' },
            review: { value: 'All checks passed against blockout.' },
          },
          output_schema: {
            type: 'object',
            additionalProperties: false,
            properties: { notes: { type: 'string' } },
            required: ['notes'],
          },
        },
        deliver: {
          type: 'transform',
          inputs: {
            frames: { ref: 'nodes.prod_loop.output.frames' },
            approval: { ref: 'nodes.approve.output' },
          },
          output_schema: { type: 'object' },
        },
      },
      edges: [
        { source: 'prod_loop', target: 'approve' },
        { source: 'approve', target: 'deliver' },
      ],
      output: {
        frames: { ref: 'nodes.deliver.output.frames' },
        approval: { ref: 'nodes.deliver.output.approval' },
      },
    },
  };
  expect((await request.post('/api/projects', { data: { spec } })).status()).toBe(201);

  await page.goto('/');
  await page.locator(`.project[title="${id}"]`).click();
  await expect(page.locator('.editor')).toHaveAttribute('aria-busy', 'false');

  await page.getByLabel('Run input', { exact: true }).fill(JSON.stringify({ brief: 'Campus walkthrough' }));
  await page.getByRole('button', { name: '▷ Run', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('waiting_input');

  // Loop node displays compact iteration count badge on canvas.
  await expect(page.locator('.react-flow__node[data-id="prod_loop"] .node-iter-pill')).toContainText('1 take');

  // Switch to Inspect: inline approval card appears with media compare toggle & signal pills.
  await page.getByRole('tab', { name: 'Inspect', exact: true }).click();
  const inspectPanel = page.locator('.dbg-inspector');
  const approvalCard = inspectPanel.locator('.dbg-approval-card');
  await expect(approvalCard).toBeVisible();
  await expect(approvalCard).toContainText('Approval required');
  await expect(inspectPanel.locator('.dbg-timeline .dbg-signal-pill.is-pass').first()).toContainText('0.92');

  // Toggle side-by-side Compare mode and open full-size Zoom lightbox inside the media stage.
  await approvalCard.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(approvalCard.locator('.media-compare-card')).toHaveCount(2);
  await approvalCard.getByRole('button', { name: 'Zoom', exact: true }).click();
  const lightbox = page.getByRole('dialog', { name: 'Enlarged media preview' });
  await expect(lightbox).toBeVisible();
  await expect(lightbox.locator('.media-lightbox-compare img')).toHaveCount(2);
  await lightbox.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(lightbox).toBeHidden();
  await approvalCard.getByRole('button', { name: 'Single view', exact: true }).click();
  await expect(approvalCard.locator('.media-stage')).toBeVisible();

  // Submit human approval inline right from Inspect without opening bottom console.
  await approvalCard.locator('input, textarea').first().fill('Looks great, ship final cut');
  await approvalCard.getByRole('button', { name: 'Submit and continue', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('succeeded', { timeout: 15000 });
  await expect(approvalCard).toBeHidden();

  // Final output card also offers side-by-side Compare mode.
  const finalCard = inspectPanel.locator('.dbg-section-card').last();
  await finalCard.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(finalCard.locator('.media-compare-card')).toHaveCount(2);
});

test('improve supports one-click preset suite import and upstream text-node evolution on write-tool apps', async ({ page, request }) => {
  const spec = {
    spec_version: '0.3',
    id: 'film-studio',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        brief: { type: 'string', minLength: 1 },
        duration_seconds: { type: 'integer', default: 60 },
        style: { type: 'string', default: 'architectural-walkthrough' },
      },
      required: ['brief'],
    },
    output_schema: { type: 'object' },
    models: {
      writer: { binding: 'main', requires: ['text', 'structured_output'] },
      director: { binding: 'main', requires: ['text', 'structured_output'] },
    },
    tools: {
      render: { plugin: 'memory.write', version: '1' },
    },
    resources: {
      screenwriter: { path: 'prompts/screenwriter.md', role: 'prompt' },
      director: { path: 'prompts/director.md', role: 'prompt' },
    },
    graph: {
      entry: 'screenwriter',
      nodes: {
        screenwriter: {
          type: 'model',
          model: 'writer',
          response_format: 'json',
          instructions: { resource: 'screenwriter' },
          inputs: { brief: { ref: 'input.brief' } },
          output_schema: { type: 'object', properties: { title: { type: 'string' }, acts: { type: 'array' } }, required: ['title', 'acts'] },
        },
        director: {
          type: 'model',
          model: 'director',
          response_format: 'json',
          instructions: { resource: 'director' },
          inputs: { script: { ref: 'nodes.screenwriter.output' } },
          output_schema: { type: 'object', properties: { title: { type: 'string' }, hud_policy: { type: 'string' }, shots: { type: 'array' } }, required: ['title', 'shots'] },
        },
        persist: {
          type: 'tool',
          tool: 'render',
          inputs: { content: { ref: 'nodes.director.output.title' } },
          output_schema: { type: 'object' },
        },
      },
      edges: [
        { source: 'screenwriter', target: 'director' },
        { source: 'director', target: 'persist' },
      ],
      output: { saved: { ref: 'nodes.persist.output' } },
    },
  };
  const created = await request.post('/api/projects', {
    data: {
      spec,
      resources: {
        screenwriter: 'Write a concise architectural film script.',
        director: 'Produce a camera storyboard with safe-zone HUD.',
      },
    },
  });
  expect([201, 409]).toContain(created.status());

  await page.goto('/');
  await page.locator('.project[title="film-studio"]').click();
  await expect(page.locator('.editor')).toHaveAttribute('aria-busy', 'false');

  await openView(page, 'Improve');
  // One-click preset import works both from toolbar (fresh workspace) and inside Configure drawer (repeated runs)
  await openImproveConfig(page);
  const presetBtn = page.getByRole('button', { name: /Load preset: director-storyboard-checks/i });
  await expect(presetBtn).toBeVisible();
  await presetBtn.click();
  await expect(page.locator('.opt-target')).toContainText('director');
  await expect(page.locator('.opt-target')).toContainText('director-storyboard-checks');
  // Single-node resource filter shows only `director`, hiding unrelated `screenwriter`.
  await expect(page.locator('.resource-choices')).toContainText('director');
  await expect(page.locator('.resource-choices')).not.toContainText('screenwriter');
  // Preset import raises model call cap to at least 60.
  await page.getByText('Budget and adoption criteria', { exact: true }).click();
  expect(Number(await page.getByLabel('Model call cap').inputValue())).toBeGreaterThanOrEqual(60);

  // Start improvement directly on upstream `director` despite downstream write tool
  const beforeCount = await page.locator('.opt-study-strip button').count();
  await page.getByRole('button', { name: 'Start improvement', exact: true }).click();
  await expect(async () => {
    const afterCount = await page.locator('.opt-study-strip button').count();
    expect(afterCount).toBeGreaterThan(beforeCount);
  }).toPass({ timeout: 15000 });
  await expect(page.locator('.opt-study-strip')).toContainText('completed', { timeout: 30000 });
  await expect(page.locator('.evo-chart')).toBeVisible();
  // When baseline is retained without improvement, Adopt is disabled and never shows green Validation passed.
  await expect(page.locator('.opt-split-bar')).not.toContainText('Validation passed');
  await expect(page.getByRole('button', { name: 'Adopt version', exact: true })).toBeDisabled();
});

test('schema-driven oneOf human approval renders dual action buttons and localized labels', async ({ page, request }) => {
  const id = 'schema-action-gate-' + Date.now().toString(36);
  const spec = {
    spec_version: '0.3',
    id,
    input_schema: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] },
    output_schema: { type: 'object' },
    models: {},
    tools: {},
    resources: {},
    graph: {
      entry: 'review_gate',
      nodes: {
        review_gate: {
          type: 'human',
          inputs: { summary: { value: 'Take 2 aligned with previs.' }, score: { value: 0.64 }, accepted: { value: false } },
          output_schema: {
            type: 'object',
            title: 'Final Cut Review',
            additionalProperties: false,
            properties: {
              decision: {
                title: 'Decision',
                oneOf: [
                  { const: 'approve', title: 'Approve cut' },
                  { const: 'revise', title: 'Request revision' },
                ],
                default: 'approve',
              },
              notes: { type: 'string', title: 'Revision notes', default: '' },
            },
            required: ['decision', 'notes'],
          },
        },
        deliver: {
          type: 'transform',
          inputs: { approval: { ref: 'nodes.review_gate.output' } },
          output_schema: { type: 'object' },
        },
      },
      edges: [{ source: 'review_gate', target: 'deliver' }],
      output: { approval: { ref: 'nodes.deliver.output.approval' } },
    },
  };
  expect((await request.post('/api/projects', { data: { spec } })).status()).toBe(201);

  await page.goto('/');
  await page.locator(`.project[title="${id}"]`).click();
  await expect(page.locator('.editor')).toHaveAttribute('aria-busy', 'false');

  await page.getByLabel('Run input', { exact: true }).fill(JSON.stringify({ topic: 'Campus' }));
  await page.getByRole('button', { name: '▷ Run', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('waiting_input');

  await page.getByRole('tab', { name: 'Inspect', exact: true }).click();
  const approvalCard = page.locator('.dbg-inspector .dbg-approval-card');
  await expect(approvalCard).toBeVisible();
  await expect(approvalCard).toContainText('Final Cut Review');
  // Low score (0.64) must use warn/revise tone rather than green pass tone.
  await expect(approvalCard.locator('.dbg-signal-pill.is-revise')).toContainText('0.64');
  await expect(approvalCard.getByRole('button', { name: 'Approve cut', exact: true })).toBeVisible();
  await expect(approvalCard.getByRole('button', { name: 'Request revision', exact: true })).toBeVisible();
  await expect(approvalCard.getByRole('button', { name: 'Submit and continue', exact: true })).toHaveCount(0);

  await approvalCard.getByLabel('Revision notes', { exact: true }).fill('Approved via action button');
  await approvalCard.getByRole('button', { name: 'Approve cut', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('succeeded', { timeout: 15000 });
  await expect(page.locator('.dbg-inspector')).toContainText('Approved via action button');
});

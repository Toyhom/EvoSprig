# Film Studio (EvoSprig)

A multi-agent short-film production workflow built on **EvoSprig**. A creative brief moves through an inspectable, durable multi-role pipeline—with 3D white-box previsualization, multimodal visual review, automated and human-in-the-loop revision loops, and read-only upstream node self-evolution.

## Workflow Architecture (Compact 2×3 Canvas)

```text
Row 1: Screenwriter -> Director -> Modeler (3D White-Box Previs)
                                       |
Row 2: Production Loop (Scene Builder -> Renderer -> Reviewer[vision] -> Quality Check -> Human Gate[approve/revise] -> Verdict)
         -> Approval Gate (when approved) -> Final Cut
```

- **Screenwriter (`screenwriter`)**: Turns one brief into a 4-act script with factual spatial anchors and concise screen titles.
- **Director (`director`)**: Builds a continuous camera storyboard with duration alignment, landmark anchors, and safe-zone HUD policy (evolvable via scoped RSI in **Improve** without running downstream render tools).
- **Modeler (`modeler`)**: Establishes the 3D white-box clay blockout layout, landmark dimensions, and camera clearance waypoints before final rendering.
- **Production Loop (`production_loop`)**:
  - **Scene Builder (`scene_builder`)**: Assembles lighting, materials, reflections, and camera rigs from the blockout, applying targeted fixes from either automated review or human revision notes.
  - **Renderer (`renderer`)**: Runs the external render tool (`film.render`) to produce preview frames, multimodal `review_images`, and the candidate MP4 clip.
  - **Reviewer (`reviewer`)**: Inspects `review_images` via EvoSprig's native `image_inputs` vision protocol; rejects flawed takes with actionable notes or passes to **Human Gate**.
  - **Human Gate (`human_gate`)**: Pauses for inline approval in Studio **Inspect** (`批准成片` / `打回修改`). Choosing `revise` carries human notes directly into the next take (up to the loop cap).
- **Approval Gate (`approval_gate`) & Final Cut (`final_cut`)**: Only delivers `final_cut` when approved; exhausting revision rounds without approval skips `final_cut` cleanly.

## Offline Workflow Replay & Live Self-Evolution

Seed an offline-replayable workspace (authentic 2-take revision run + 3D white-box vs calibrated render comparison frames + registered `eval-suite.json`, zero fabricated evolution scores):

```bash
python examples/film-studio/seed_demo.py --workspace .evosprig/film-demo --reset
evosprig serve --workspace .evosprig/film-demo \
  --project examples/film-studio/agent.yaml \
  --studio-dir apps/studio/dist --port 18766
```

- Pass `--pause-at-gate` to leave the run paused at `human_gate` and approve it live directly inside Studio's right-side **Inspect** panel (cross-process durable resume).
- To run a **real live-model self-evolution study** on `director` (only calls the upstream `main` binding—downstream `artist`/`vision`/`film.render` are skipped):

```bash
export DEEPSEEK_API_KEY="your-key"
python examples/film-studio/seed_demo.py --workspace .evosprig/film-demo --reset --run-live-evolution
```

## Live Renderer Worker

```bash
export EVOSPRIG_RENDER_TOKEN="local-render-token"
python examples/film-studio/renderer_service.py --port 18890
```

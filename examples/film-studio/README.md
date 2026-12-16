# Film Studio (EvoSprig)

A multi-agent short-film production workflow built on **EvoSprig**. Instead of relying on a single fragile prompt, a creative brief moves through an inspectable, durable multi-role pipeline—complete with 3D white-box previsualization, automated quality review and revision loops, human approval, and scoped self-evolution.

## Workflow Architecture

```text
Screenwriter -> Director -> Modeler (3D Previs) -> Production Loop (Scene Builder -> Renderer -> Reviewer -> Verdict)
                                                          ^_______________________ revision notes ___________________|
                                                -> Human Gate -> Final Cut
```

- **Screenwriter (`screenwriter`)**: Turns one brief into a 4-act script with factual spatial anchors and concise screen titles.
- **Director (`director`)**: Builds a continuous camera storyboard with framing checks and HUD safe-zone rules (evolvable via scoped RSI in **Improve**).
- **Modeler (`modeler`)**: Establishes the 3D white-box clay blockout layout, landmark dimensions, and camera clearance waypoints before final rendering.
- **Production Loop (`production_loop`)**:
  - **Scene Builder (`scene_builder`)**: Assembles lighting, materials, reflections, and camera rigs from the blockout, applying targeted fixes on revision takes.
  - **Renderer (`renderer`)**: Runs the external render tool (`film.render`) to produce preview frames and the candidate MP4 cut.
  - **Reviewer (`reviewer`)**: Checks proportions against the 3D blockout, water reflections, and title safe zones; rejects flawed takes with actionable notes or approves the cut.
- **Human Gate (`human_gate`) & Final Cut (`final_cut`)**: Pauses for inline approval in Studio **Inspect** before assembling the final video, white-box vs render comparison frames, and script bundle.

## Instant Offline Replay in EvoSprig Studio

Seed a complete workspace with an authentic 2-take revision run (Take 1 rejected `0.64` -> Take 2 calibrated `0.92`), 3D white-box previs vs final render frames, and a `director` self-evolution study (`0.62 -> 0.88`), then open Studio:

```bash
python examples/film-studio/seed_demo.py --workspace .evosprig/film-demo --reset
evosprig serve --workspace .evosprig/film-demo \
  --project examples/film-studio/agent.yaml \
  --studio-dir apps/studio/dist --port 18766
```

Open **http://127.0.0.1:18766** on **Canvas**:
1. Inspect the 6-stage graph, click `modeler` to view the 3D white-box blockout, or drill into `production_loop` to trace Take 1 (`0.64`) -> Take 2 (`0.92`).
2. Open right-side **Inspect** to watch the final cut and toggle **Compare** to inspect the 3D white-box blockout alongside the calibrated render.
3. Pass `--pause-at-gate` to `seed_demo.py` to test inline human approval directly inside **Inspect**.
4. Switch to **Improve** to inspect or run node-scoped self-evolution on `director` (or `screenwriter` / `modeler`) without triggering downstream render writes.

To preview your own 16:9 film inside the demo, replace `examples/film-studio/assets/final-cut.mp4` and re-run `seed_demo.py --reset`.

## Live Model & Renderer Setup

Configure compatible model endpoints in `deployment.example.yaml` (supports both `/chat/completions` and high-reasoning `/responses` endpoints via `api_mode: responses` and long timeouts) and start the local render worker:

```bash
export EVOSPRIG_RENDER_TOKEN="local-render-token"
python examples/film-studio/renderer_service.py --port 18890
```

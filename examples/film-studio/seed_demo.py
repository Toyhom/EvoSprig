"""Seed an offline-replayable EvoSprig workspace for Film Studio.

Runs the real EvoSprig Runtime with standard MockProvider instances and standard tool
bindings so paused runs are resumable across processes by `evosprig serve`. Registers
the multi-dimensional `eval-suite.json` without fabricating evolution scores; pass
`--run-live-evolution` with a configured API key to execute a real evolution study.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path

import yaml

from evosprig.config import make_models
from evosprig.core.journal import Scope
from evosprig.core.protocols import ModelResponse, Tool, ToolRegistry, Usage
from evosprig.core.runtime import Runtime
from evosprig.core.spec import canonical_json, load_spec
from evosprig.core.version import compile_agent
from evosprig.evaluation.slice import slice_spec_for_metric
from evosprig.evaluation.suite import EvalSuite
from evosprig.evolution.study import StudyConfig, execute_study
from evosprig.plugins import sqlite_checkpoint
from evosprig.plugins.external_http import ExternalHTTPConfig
from evosprig.plugins.mock import MockProvider
from evosprig.plugins.sqlite_journal import SQLiteJournal
from evosprig.plugins.sqlite_projects import ProjectStore
from evosprig.plugins.sqlite_studies import StudyStore
from render import ensure_demo_assets

HERE = Path(__file__).resolve().parent


def _png_data_uri(path: Path) -> str:
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def _build_demo_providers(project_id: str) -> dict[str, MockProvider]:
    """Use standard MockProvider instances (resumable across processes via restore_models)."""
    base = f"/api/projects/{project_id}/media"

    screenwriter_payload = {
        "title": "滨水科研园区三维漫游与建筑结构展示",
        "logline": "从主楼尖塔起飞，串联跨河连廊与三院区轴线，再以结构拆解回溯比例校准过程。",
        "factual_anchors": [
            "主楼高度 116m，立面 7 列玻璃幕墙，顶部阶梯冠冕与尖塔",
            "跨河桁架连廊横跨主河道，水面呈现对称倒影",
            "左下角保留安全区定位小地图与双语地标字幕",
        ],
        "acts": [
            {
                "act": "Act 1",
                "headline": "地标起飞 · 全景总览",
                "narration": "从主楼尖塔拉远，整片滨水科研园区沿河轴线徐徐展开。",
                "duration_seconds": 14,
            },
            {
                "act": "Act 2",
                "headline": "连廊穿越 · 水面光影",
                "narration": "镜头低空掠过跨河桁架连廊与河面，呈现建筑群与水景对称倒影。",
                "duration_seconds": 18,
            },
            {
                "act": "Act 3",
                "headline": "结构拆解 · 比例校准",
                "narration": "切入结构标线视图，逐项对照白模比例、立面面宽与安全区字幕。",
                "duration_seconds": 16,
            },
            {
                "act": "Act 4",
                "headline": "暮色入夜 · 全景定格",
                "narration": "天光切入暮色，建筑立面灯光依次点亮，拉升至园区全景落版。",
                "duration_seconds": 12,
            },
        ],
    }

    director_payload = {
        "title": "滨水科研园区三维漫游与建筑结构展示",
        "primary_landmark": "滨水科研主楼与跨河桁架连廊",
        "total_duration_seconds": 60,
        "hud_policy": "bottom-left safe-zone margin >= 6%, bilingual caption <= 14 chars",
        "shots": [
            {
                "id": "shot-01",
                "act": "Act 1",
                "duration_seconds": 14,
                "camera": "High crane pull-back from main tower spire to full waterfront panorama",
                "subject": "Main research tower & central green axis",
                "lighting": "Clear morning daylight",
                "caption": "主楼地标 · 园区全景",
                "checks": ["7-bay tower facade width ratio", "spire silhouette proportion"],
            },
            {
                "id": "shot-02",
                "act": "Act 2",
                "duration_seconds": 18,
                "camera": "Low glide beneath cross-river truss corridor skimming water surface",
                "subject": "Cross-river truss bridge & symmetric river reflection",
                "lighting": "Crisp sky with planar water reflection",
                "caption": "跨河连廊 · 水面倒影",
                "checks": ["planar water reflection visible", "truss diagonal alignment"],
            },
            {
                "id": "shot-03",
                "act": "Act 3",
                "duration_seconds": 16,
                "camera": "Orthographic elevation check against 3D white-box blockout anchors",
                "subject": "Facade elevation & crown calibration",
                "lighting": "Architectural twilight slate",
                "caption": "结构校准 · 白模对照",
                "checks": ["blockout anchors aligned", "HUD inside safe-zone"],
            },
            {
                "id": "shot-04",
                "act": "Act 4",
                "duration_seconds": 12,
                "camera": "Slow twilight ascent revealing illuminated campus skyline",
                "subject": "Full waterfront campus at dusk",
                "lighting": "Warm architectural lights at blue hour",
                "caption": "昼夜光影 · 全景定格",
                "checks": ["smooth dusk transition", "clean closing title"],
            },
        ],
    }

    modeler_payload = {
        "stage_summary": "完成园区 3D 白模预演：锁定 7 列玻璃幕墙主楼（116m）、跨河双桁架连廊与 6 点连续运镜机位，安全净空 >= 12m。",
        "blockout_mode": "clay-whitebox-3d",
        "previs": {
            "uri": f"{base}/previs-blockout.png",
            "media_type": "image/png",
            "label": "3D 白模预演 · Modeler Blockout",
        },
        "landmarks": [
            {
                "name": "科研主楼",
                "dimensions": "面宽 42m × 进深 30m（7 列幕墙）",
                "elevation": "主楼 88m + 阶梯冠冕 10m + 尖塔至 116m",
                "anchor_notes": "轴线居中，作为起飞与全景落版基准锚点",
            },
            {
                "name": "跨河桁架连廊",
                "dimensions": "主跨 180m × 净高 8.5m",
                "elevation": "河面标高 +14m",
                "anchor_notes": "左右双翼对称衔接两岸建筑群，预留镜面水反射区",
            },
            {
                "name": "滨水天际线组团",
                "dimensions": "东西两侧共 6 栋配套院区体块",
                "elevation": "36m–62m 阶梯退台",
                "anchor_notes": "不遮挡主楼轮廓与左下角字幕安全区",
            },
        ],
        "camera_waypoints": [
            {"shot_id": "shot-01", "position": "CAM-1 (0, -180, 92)", "target": "主楼尖塔", "clearance": "22m"},
            {"shot_id": "shot-02", "position": "CAM-4 (0, -95, 18)", "target": "跨河连廊中轴", "clearance": "14m"},
            {"shot_id": "shot-04", "position": "CAM-6 (140, -210, 74)", "target": "园区全景", "clearance": "35m"},
        ],
    }

    builder_take1 = {
        "take": 1,
        "render_profile": "twilight-architectural-v1",
        "summary": "生成首轮镜头资产：完成主楼玻璃材质、连廊灯光与四段航拍机位装配。",
        "look_dev": {
            "tower_bays": 6,
            "tower_width_scale": 1.08,
            "spire_height_scale": 0.72,
            "planar_water_reflection": False,
            "hud_safe_margin_pct": 2.0,
        },
        "applied_fixes": [],
    }
    builder_take2 = {
        "take": 2,
        "render_profile": "twilight-architectural-v2",
        "summary": "按审片意见修订：对齐白模收窄主楼面宽 8% 补齐 7 列幕墙、开启河面镜面反射并将 HUD 移入安全区。",
        "look_dev": {
            "tower_bays": 7,
            "tower_width_scale": 1.0,
            "spire_height_scale": 1.0,
            "planar_water_reflection": True,
            "hud_safe_margin_pct": 6.5,
        },
        "applied_fixes": [
            "对照 3D 白模将主楼立面面宽收窄 8%，补齐 7 列幕墙与尖塔高宽比",
            "为跨河桁架连廊与主楼开启河面平面反射层（planar_water_reflection: true）",
            "将左下角定位小地图 HUD 边距上调至 6.5% 避让边缘裁切区",
        ],
    }

    reviewer_take1 = {
        "accepted": False,
        "score": 0.64,
        "verdict_summary": "首轮打回返工（0.64）：主楼面宽较白模偏宽约 8% 且尖塔偏矮，跨河连廊缺少水面反射，左下角 HUD 贴边越界。",
        "issues": [
            "主楼立面宽度偏宽 8%（仅 6 列幕墙），偏离建模师 7 列白模锚点",
            "河面未渲染主楼与跨河连廊倒影，水面质感偏平",
            "左下角 HUD 边距仅 2%，超出安全区存在边缘裁切风险",
        ],
        "revision_notes": "请对照 3D 白模将主楼面宽收窄 8% 改为 7 列幕墙并抬高尖塔比例；开启河面平面倒影；将左下角小地图 HUD 内缩至 >= 6% 安全区。",
    }
    reviewer_take2 = {
        "accepted": True,
        "score": 0.92,
        "verdict_summary": "第二轮审片通过（0.92）：主楼 7 列幕墙与尖塔比例与 3D 白模完全贴合，河面与连廊倒影自然，安全区与比例检查全绿。",
        "issues": [],
        "revision_notes": "",
    }

    return {
        "main": MockProvider(
            [
                ModelResponse(json.dumps(screenwriter_payload, ensure_ascii=False), usage=Usage(840, 410), model="studio-writer"),
                ModelResponse(json.dumps(director_payload, ensure_ascii=False), usage=Usage(1120, 560), model="studio-director"),
                ModelResponse(json.dumps(modeler_payload, ensure_ascii=False), usage=Usage(1280, 620), model="studio-modeler"),
            ],
            conform_schema=True,
        ),
        "artist": MockProvider(
            [
                ModelResponse(json.dumps(builder_take1, ensure_ascii=False), usage=Usage(1940, 1280), model="studio-artist"),
                ModelResponse(json.dumps(builder_take2, ensure_ascii=False), usage=Usage(2180, 1340), model="studio-artist"),
            ],
            conform_schema=True,
        ),
        "vision": MockProvider(
            [
                ModelResponse(json.dumps(reviewer_take1, ensure_ascii=False), usage=Usage(1350, 320), model="studio-reviewer"),
                ModelResponse(json.dumps(reviewer_take2, ensure_ascii=False), usage=Usage(1290, 260), model="studio-reviewer"),
            ],
            conform_schema=True,
        ),
    }


def _make_demo_render_tool(project_id: str, demo_assets: dict[str, Path]) -> ToolRegistry:
    calls = {"count": 0}
    previs_b64 = _png_data_uri(demo_assets["previs"])
    take1_b64 = _png_data_uri(demo_assets["take1"])
    take2_b64 = _png_data_uri(demo_assets["take2"])

    def render_handler(storyboard: dict, shot_package: dict, scene_layout: dict | None = None):
        calls["count"] += 1
        take = int(shot_package.get("take") or calls["count"])
        base = f"/api/projects/{project_id}/media"
        if take == 1:
            return {
                "job_id": "render-take-01",
                "duration_seconds": 60,
                "film": {
                    "uri": f"{base}/final-cut.mp4",
                    "media_type": "video/mp4",
                    "poster": f"{base}/take1-frame.png",
                    "label": "首轮渲染 · Take 1 Draft",
                },
                "frames": [
                    {
                        "uri": f"{base}/previs-blockout.png",
                        "media_type": "image/png",
                        "label": "3D 白模预演 · Modeler Blockout",
                    },
                    {
                        "uri": f"{base}/take1-frame.png",
                        "media_type": "image/png",
                        "label": "Take 1 · 审片待修订帧（0.64）",
                    },
                ],
                "review_images": [
                    {"uri": previs_b64, "media_type": "image/png", "label": "3D White-Box Blockout"},
                    {"uri": take1_b64, "media_type": "image/png", "label": "Take 1 Draft"},
                ],
                "metrics": {"take": 1, "resolution": "1280x720", "fps": 30},
            }
        return {
            "job_id": f"render-take-{take:02d}",
            "duration_seconds": 60,
            "film": {
                "uri": f"{base}/final-cut.mp4",
                "media_type": "video/mp4",
                "poster": f"{base}/poster.png",
                "label": f"复渲成片 · Take {take} Final Cut (720p)",
            },
            "frames": [
                {
                    "uri": f"{base}/previs-blockout.png",
                    "media_type": "image/png",
                    "label": "3D 白模预演 · Modeler Blockout",
                },
                {
                    "uri": f"{base}/take2-frame.png",
                    "media_type": "image/png",
                    "label": f"Take {take} · 校准成片帧（0.92）",
                },
                {
                    "uri": f"{base}/take1-frame.png",
                    "media_type": "image/png",
                    "label": "Take 1 · 首轮打回帧（0.64）",
                },
            ],
            "review_images": [
                {"uri": previs_b64, "media_type": "image/png", "label": "3D White-Box Blockout"},
                {"uri": take2_b64, "media_type": "image/png", "label": f"Take {take} Calibrated"},
            ],
            "metrics": {"take": take, "resolution": "1280x720", "fps": 30, "checks_passed": 27},
        }

    registry = ToolRegistry()
    registry.register(
        Tool(
            "film.render",
            "Render 3D scene frames and candidate film clip",
            {"type": "object"},
            {"type": "object"},
            render_handler,
            side_effect="write",
        )
    )
    # Record standard external_http tool binding so cross-process `evosprig serve` can resume paused runs.
    profile_raw = yaml.safe_load((HERE / "deployment.example.yaml").read_text(encoding="utf-8"))
    render_cfg = ExternalHTTPConfig.model_validate(profile_raw["tools"]["film.render"])
    registry.bindings["film.render"] = render_cfg.model_dump(mode="json")
    return registry


def _assign_realistic_timestamps(journal: SQLiteJournal, run_id: str) -> None:
    """Space event timestamps cleanly so Studio displays realistic per-role durations."""
    step_durations = {
        "graph/screenwriter": 4.2,
        "graph/director": 6.8,
        "graph/modeler": 7.5,
        "graph/production_loop/iteration-0/scene_builder": 10.6,
        "graph/production_loop/iteration-0/renderer": 8.4,
        "graph/production_loop/iteration-0/reviewer": 3.9,
        "graph/production_loop/iteration-0/quality_check": 0.1,
        "graph/production_loop/iteration-0/verdict": 0.2,
        "graph/production_loop/iteration-1/scene_builder": 8.9,
        "graph/production_loop/iteration-1/renderer": 8.6,
        "graph/production_loop/iteration-1/reviewer": 3.4,
        "graph/production_loop/iteration-1/quality_check": 0.1,
        "graph/production_loop/iteration-1/human_gate": 2.1,
        "graph/production_loop/iteration-1/approval_verdict": 0.1,
        "graph/production_loop/iteration-1/verdict": 0.2,
        "graph/approval_gate": 0.1,
        "graph/final_cut": 0.6,
    }
    cursor = datetime(2026, 12, 16, 9, 10, 0, tzinfo=timezone.utc)
    starts: dict[str, datetime] = {}
    with journal._transaction() as db:
        rows = db.execute(
            "SELECT sequence, body FROM runtime_events WHERE run_id=? ORDER BY sequence",
            (run_id,),
        ).fetchall()
        for seq, raw in rows:
            ev = json.loads(raw)
            etype = ev.get("type")
            nid = ev.get("node_id")
            if etype == "node.started" and isinstance(nid, str):
                starts[nid] = cursor
                ev["timestamp"] = cursor.isoformat()
                cursor += timedelta(milliseconds=120)
            elif etype in {"node.completed", "node.waiting_input"} and isinstance(nid, str):
                dur = step_durations.get(nid, 0.4)
                base_start = starts.get(nid, cursor)
                end_t = max(cursor + timedelta(milliseconds=80), base_start + timedelta(seconds=dur))
                cursor = end_t
                ev["timestamp"] = end_t.isoformat()
                cursor += timedelta(milliseconds=180)
            else:
                ev["timestamp"] = cursor.isoformat()
                cursor += timedelta(milliseconds=160)
            db.execute(
                "UPDATE runtime_events SET body=? WHERE run_id=? AND sequence=?",
                (canonical_json(ev), run_id, seq),
            )
        cp_row = db.execute(
            "SELECT body FROM runtime_checkpoints WHERE id=?", (run_id,)
        ).fetchone()
        if cp_row:
            cp = sqlite_checkpoint.unpack(db, run_id, cp_row[0])
            cp["active_seconds"] = round(sum(step_durations.values()), 2)
            packed, blobs = sqlite_checkpoint.pack(cp)
            sqlite_checkpoint.write(db, run_id, packed, blobs)


def _register_eval_suite(workspace: Path, spec, compiled) -> str:
    """Register the real eval-suite.json in StudyStore (never writes fabricated scores)."""
    scope = Scope(spec.id)
    studies = StudyStore(workspace / "studies.sqlite")
    studies.put(scope, compiled)
    suite_data = json.loads((HERE / "eval-suite.json").read_text(encoding="utf-8"))
    suite = EvalSuite.model_validate(suite_data)
    return studies.put_suite(scope, suite)


async def _run_live_director_evolution(workspace: Path, spec, compiled, profile: Path, method: str = "opro") -> str:
    """Execute a genuine live-model evolution study on `director` via execute_study()."""
    scope = Scope(spec.id)
    studies = StudyStore(workspace / "studies.sqlite")
    studies.put(scope, compiled)
    suite_data = json.loads((HERE / "eval-suite.json").read_text(encoding="utf-8"))
    suite = EvalSuite.model_validate(suite_data)
    suite_id = studies.put_suite(scope, suite)

    sliced = slice_spec_for_metric(spec, suite.metric)
    eval_spec = sliced[0] if sliced is not None else spec
    models = make_models(eval_spec, profile, mock=False)
    proposer = models["main"] if "main" in models else next(iter(models.values()))
    config = StudyConfig.model_validate(
        {
            "method": method,
            "target": {"node": "/graph/nodes/director", "modules": ["prompt"]},
            "rounds": 2,
            "budget": {
                "max_candidates": 6,
                "max_evaluations": 48,
                "max_model_calls": 96,
                "max_total_tokens": 240000,
                "max_seconds": 600.0,
            },
            "gate": {"min_gain": 0.0, "min_samples": 2},
        }
    )
    record = studies.create_study(
        scope,
        compiled.version_id,
        suite_id,
        config.model_dump(),
        {
            "models": Runtime(models)._engine.model_metadata(),
            "proposer": Runtime({"proposer": proposer})._engine.model_metadata()["proposer"],
            "tools": {},
            "evaluation": {},
            "mock": False,
        },
    )
    gen = studies.claim_study(scope, record["id"], "live-cli")
    result = await execute_study(
        base=compiled,
        suite=suite,
        config=config,
        models=models,
        proposer=proposer,
        workspace=workspace / "evaluation",
        store=studies,
        scope=scope,
        job_id=record["id"],
        mock=False,
        on_event=lambda ev: studies.update_study(scope, record["id"], "live-cli", gen, event=ev),
        on_usage=lambda usage: studies.update_study(scope, record["id"], "live-cli", gen, usage=usage),
    )
    studies.update_study(
        scope,
        record["id"],
        "live-cli",
        gen,
        status=result["status"],
        result=result,
        usage=result["usage"],
        error=result.get("error"),
    )
    return record["id"]


async def seed_workspace(
    workspace: Path,
    *,
    reset: bool = False,
    pause_at_gate: bool = False,
    register_suite: bool = True,
    run_live_evolution: bool = False,
    profile: Path | None = None,
    method: str = "opro",
) -> dict[str, str]:
    workspace = Path(workspace)
    if reset and workspace.exists():
        shutil.rmtree(workspace)
    workspace.mkdir(parents=True, exist_ok=True)

    # 1. Generate & copy media assets into <workspace>/media/film-studio/
    demo_assets = ensure_demo_assets()
    spec = load_spec(HERE / "agent.yaml")
    compiled = compile_agent(spec, HERE)
    media_dir = workspace / "media" / spec.id
    media_dir.mkdir(parents=True, exist_ok=True)
    for asset_path in demo_assets.values():
        if asset_path.exists():
            shutil.copy2(asset_path, media_dir / asset_path.name)

    # 2. Register project in projects.sqlite with compact 2x3 layout & groups
    studio_meta = json.loads((HERE / "studio.json").read_text(encoding="utf-8"))
    projects = ProjectStore(workspace / "projects.sqlite")
    try:
        projects.get(spec.id)
    except KeyError:
        projects.create(
            spec,
            layout=studio_meta.get("layout", {}),
            resources=compiled.resources,
            canvas=studio_meta.get("canvas", {}),
        )

    # 3. Execute an offline replay run through standard Runtime -> SQLiteJournal
    journal = SQLiteJournal(workspace / "runs.sqlite")
    scope = Scope(spec.id)
    existing_runs = journal.list(scope)
    if existing_runs:
        run_id = existing_runs[0]["run_id"]
    else:
        providers = _build_demo_providers(spec.id)
        tools = _make_demo_render_tool(spec.id, demo_assets)
        runtime = Runtime(providers, tools, journal=journal, allow_writes=True)
        sample_input = json.loads((HERE / "sample.json").read_text(encoding="utf-8"))
        first_pass = await runtime.run(compiled, sample_input, scope=scope)
        assert first_pass.status == "waiting_input", f"unexpected status: {first_pass.status} {first_pass.error}"
        if pause_at_gate:
            _assign_realistic_timestamps(journal, first_pass.run_id)
            run_id = first_pass.run_id
        else:
            gate = first_pass.waiting[0]
            journal.respond(
                first_pass.run_id,
                gate["path"],
                {"decision": "approve", "notes": "第二轮主楼立面比例与 3D 白模完全对齐，跨河连廊倒影自然，确认导出成片。"},
            )
            final_pass = await runtime.resume(first_pass.run_id)
            assert final_pass.status == "succeeded", f"resume failed: {final_pass.status} {final_pass.error}"
            _assign_realistic_timestamps(journal, final_pass.run_id)
            run_id = final_pass.run_id

    # 4. Register real eval-suite (and optionally run a genuine live-model evolution study)
    suite_id = _register_eval_suite(workspace, spec, compiled) if register_suite else ""
    study_id = ""
    if run_live_evolution:
        study_id = await _run_live_director_evolution(
            workspace, spec, compiled, profile or (HERE / "deployment.example.yaml"), method=method
        )
    return {
        "workspace": str(workspace),
        "project_id": spec.id,
        "run_id": run_id,
        "suite_id": suite_id,
        "study_id": study_id,
    }


def main():
    parser = argparse.ArgumentParser(description="Seed an offline-replayable Film Studio workspace")
    parser.add_argument("--workspace", default=".evosprig/film-demo")
    parser.add_argument("--reset", action="store_true", help="Recreate workspace from scratch")
    parser.add_argument("--pause-at-gate", action="store_true", help="Leave the run paused at human_gate for live approval")
    parser.add_argument("--no-suite", action="store_true", help="Skip pre-registering eval-suite.json")
    parser.add_argument("--run-live-evolution", action="store_true", help="Run a real live-model evolution study on director (requires API key)")
    parser.add_argument("--profile", default=str(HERE / "deployment.example.yaml"), help="Deployment YAML profile for live evolution")
    parser.add_argument("--method", default="opro", help="Evolution method for --run-live-evolution")
    args = parser.parse_args()
    summary = asyncio.run(
        seed_workspace(
            Path(args.workspace),
            reset=args.reset,
            pause_at_gate=args.pause_at_gate,
            register_suite=not args.no_suite,
            run_live_evolution=args.run_live_evolution,
            profile=Path(args.profile),
            method=args.method,
        )
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

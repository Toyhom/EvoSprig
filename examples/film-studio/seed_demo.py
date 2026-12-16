"""Seed an offline-replayable EvoSprig workspace for Film Studio.

Runs the real EvoSprig Runtime (with deterministic scripted role & render handlers)
to populate authentic checkpoints across Screenwriter -> Director -> Modeler (3D white-box
previs) -> Production Loop (Take 1 rejected 0.64 -> Take 2 calibrated 0.92) -> Human Gate
-> Final Cut, plus a Director self-evolution study (`v1 -> v2`) inside the workspace stores.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import shutil
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from evosprig.core.journal import Scope
from evosprig.core.protocols import ModelResponse, Tool, ToolRegistry, Usage
from evosprig.core.runtime import Runtime
from evosprig.core.spec import canonical_json, load_spec
from evosprig.core.version import compile_agent, compile_snapshot
from evosprig.evaluation.suite import EvalSuite
from evosprig.evolution.study import StudyConfig
from evosprig.plugins import sqlite_checkpoint
from evosprig.plugins.mock import MockProvider
from evosprig.plugins.sqlite_journal import SQLiteJournal
from evosprig.plugins.sqlite_projects import ProjectStore
from evosprig.plugins.sqlite_studies import StudyStore
from render import ensure_demo_assets

HERE = Path(__file__).resolve().parent

EVOLVED_DIRECTOR_PROMPT = """You are the Director in a multi-agent film studio built on EvoSprig.

Translate the approved script into a shot-by-shot camera storyboard for 3D previsualization and rendering:
1. Specify shot ID, act name, duration in seconds, camera trajectory, focal subject, lighting state, and HUD caption.
2. Keep shot transitions spatially continuous along a single coherent map so the camera flows naturally between landmarks.
3. Enforce a landmark proportion checklist (7-bay facade ratio, crown-to-tower height ratio) and planar water-reflection anchor on waterfront shots.
4. Reserve a safe-zone HUD margin >= 6% at bottom-left so minimap and title overlays never collide with hero architecture.
5. Attach explicit geometric and framing acceptance criteria to each shot for the downstream Modeler and Reviewer.

Return valid JSON matching the required output schema.
"""


class ScriptedCrewProvider(MockProvider):
    """Deterministic multi-role studio responses exercising a real 2-take revision loop."""

    def __init__(self, project_id: str = "film-studio"):
        super().__init__()
        self.project_id = project_id
        self.builder_take = 0
        self.reviewer_take = 0

    async def complete(self, request):
        self.requests.append(request)
        system_prompt = str(request.messages[0].get("content") or "")

        if "You are the Screenwriter" in system_prompt:
            payload = {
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
            return ModelResponse(
                text=json.dumps(payload, ensure_ascii=False),
                usage=Usage(840, 410),
                model="studio-writer",
            )

        if "You are the Director" in system_prompt:
            payload = {
                "title": "滨水科研园区三维漫游与建筑结构展示",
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
            return ModelResponse(
                text=json.dumps(payload, ensure_ascii=False),
                usage=Usage(1120, 560),
                model="studio-director",
            )

        if "You are the 3D Modeler" in system_prompt:
            base = f"/api/projects/{self.project_id}/media"
            payload = {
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
            return ModelResponse(
                text=json.dumps(payload, ensure_ascii=False),
                usage=Usage(1280, 620),
                model="studio-modeler",
            )

        if "You are the Scene Builder" in system_prompt:
            self.builder_take += 1
            if self.builder_take == 1:
                payload = {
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
                return ModelResponse(
                    text=json.dumps(payload, ensure_ascii=False),
                    usage=Usage(1940, 1280),
                    model="studio-artist",
                )
            payload = {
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
            return ModelResponse(
                text=json.dumps(payload, ensure_ascii=False),
                usage=Usage(2180, 1340),
                model="studio-artist",
            )

        if "You are the Quality Reviewer" in system_prompt:
            self.reviewer_take += 1
            if self.reviewer_take == 1:
                payload = {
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
                return ModelResponse(
                    text=json.dumps(payload, ensure_ascii=False),
                    usage=Usage(1350, 320),
                    model="studio-reviewer",
                )
            payload = {
                "accepted": True,
                "score": 0.92,
                "verdict_summary": "第二轮审片通过（0.92）：主楼 7 列幕墙与尖塔比例与 3D 白模完全贴合，河面与连廊倒影自然，安全区与比例检查全绿。",
                "issues": [],
                "revision_notes": "",
            }
            return ModelResponse(
                text=json.dumps(payload, ensure_ascii=False),
                usage=Usage(1290, 260),
                model="studio-reviewer",
            )

        return ModelResponse(text="{}", usage=Usage(100, 20), model="studio-default")


def _make_demo_render_tool(project_id: str) -> ToolRegistry:
    calls = {"count": 0}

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
                "metrics": {"take": 1, "resolution": "1280x720", "fps": 30},
            }
        return {
            "job_id": "render-take-02",
            "duration_seconds": 60,
            "film": {
                "uri": f"{base}/final-cut.mp4",
                "media_type": "video/mp4",
                "poster": f"{base}/poster.png",
                "label": "复渲成片 · Take 2 Final Cut (720p)",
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
                    "label": "Take 2 · 校准成片帧（0.92）",
                },
                {
                    "uri": f"{base}/take1-frame.png",
                    "media_type": "image/png",
                    "label": "Take 1 · 首轮打回帧（0.64）",
                },
            ],
            "metrics": {"take": 2, "resolution": "1280x720", "fps": 30, "checks_passed": 27},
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
        "graph/production_loop/iteration-0/verdict": 0.2,
        "graph/production_loop/iteration-1/scene_builder": 8.9,
        "graph/production_loop/iteration-1/renderer": 8.6,
        "graph/production_loop/iteration-1/reviewer": 3.4,
        "graph/production_loop/iteration-1/verdict": 0.2,
        "graph/human_gate": 2.1,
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


def _seed_director_rsi_study(workspace: Path, spec, base_version) -> str:
    """Seed a completed node-scoped RSI evolution study on `director` (`0.62 -> 0.88`)."""
    scope = Scope(spec.id)
    studies = StudyStore(workspace / "studies.sqlite")
    studies.put(scope, base_version)

    evolved_resources = dict(base_version.resources)
    evolved_resources["director"] = EVOLVED_DIRECTOR_PROMPT
    evolved_version = compile_snapshot(spec, evolved_resources)
    studies.put(scope, evolved_version)

    suite_data = json.loads((HERE / "eval-suite.json").read_text(encoding="utf-8"))
    suite = EvalSuite.model_validate(suite_data)
    suite_id = studies.put_suite(scope, suite)

    existing = studies.studies(scope)
    if existing:
        return existing[0]["id"]

    config = StudyConfig.model_validate(
        {
            "method": "gepa",
            "target": {"node": "/graph/nodes/director", "modules": ["prompt"]},
            "goal": {"score": 0.85, "patience": 2},
            "rounds": 4,
            "budget": {
                "max_candidates": 6,
                "max_evaluations": 24,
                "max_model_calls": 40,
                "max_total_tokens": 120000,
                "max_seconds": 600.0,
            },
        }
    ).model_dump()
    record = studies.create_study(
        scope,
        base_version.version_id,
        suite_id,
        config,
        {"models": {}, "proposer": {}, "tools": {}, "evaluation": {}, "mock": True},
    )
    gen = studies.claim_study(scope, record["id"], "seed-demo")
    t0 = time.time() - 180

    trajectory = [
        ("search", 0.62, 2, base_version.version_id),
        ("selection", 0.62, 1, base_version.version_id),
        ("search", 0.71, 2, "cand-1"),
        ("selection", 0.71, 1, "cand-1"),
        ("search", 0.77, 2, "cand-2"),
        ("selection", 0.77, 1, "cand-2"),
        ("search", 0.84, 2, "cand-3"),
        ("selection", 0.84, 1, "cand-3"),
        ("selection", 0.88, 1, evolved_version.version_id),
    ]
    for idx, (split, score, count, ver) in enumerate(trajectory, start=1):
        studies.update_study(
            scope,
            record["id"],
            "seed-demo",
            gen,
            event={
                "sequence": idx,
                "time": t0 + idx * 14,
                "type": "evaluation.completed",
                "data": {"split": split, "score": score, "count": count, "version_id": ver},
            },
        )

    release_baseline_samples = [
        {
            "sample_id": "release-waterfront-park",
            "input": suite_data["release"][0]["input"],
            "score": 0.60,
            "run": {
                "status": "succeeded",
                "output": {
                    "storyboard": {
                        "hud_policy": "bottom-left caption",
                        "shots": [
                            {"id": "shot-01", "caption": "园区主楼", "checks": ["basic framing"]},
                            {"id": "shot-02", "caption": "河道连廊", "checks": ["bridge visible"]},
                        ],
                    }
                },
            },
        },
        {
            "sample_id": "release-multi-campus",
            "input": suite_data["release"][1]["input"],
            "score": 0.64,
            "run": {
                "status": "succeeded",
                "output": {
                    "storyboard": {
                        "hud_policy": "overlay corner label",
                        "shots": [
                            {"id": "shot-01", "caption": "三校全景", "checks": ["wide angle"]},
                        ],
                    }
                },
            },
        },
    ]
    release_evolved_samples = [
        {
            "sample_id": "release-waterfront-park",
            "input": suite_data["release"][0]["input"],
            "score": 0.89,
            "run": {
                "status": "succeeded",
                "output": {
                    "storyboard": {
                        "hud_policy": "bottom-left safe-zone margin >= 6%, bilingual caption <= 14 chars",
                        "shots": [
                            {
                                "id": "shot-01",
                                "caption": "主楼地标 · 园区全景",
                                "checks": ["7-bay tower facade width ratio", "spire silhouette proportion"],
                            },
                            {
                                "id": "shot-02",
                                "caption": "跨河连廊 · 水面倒影",
                                "checks": ["planar water reflection visible", "HUD inside safe-zone"],
                            },
                        ],
                    }
                },
            },
        },
        {
            "sample_id": "release-multi-campus",
            "input": suite_data["release"][1]["input"],
            "score": 0.87,
            "run": {
                "status": "succeeded",
                "output": {
                    "storyboard": {
                        "hud_policy": "bottom-left safe-zone margin >= 6%, landmark ratio checklist",
                        "shots": [
                            {
                                "id": "shot-01",
                                "caption": "三校同框 · 沿河轴线",
                                "checks": ["blockout aspect ratio", "planar reflection anchor"],
                            },
                        ],
                    }
                },
            },
        },
    ]

    rel_base_report = {
        "suite_id": suite_id,
        "split": "release",
        "version_id": base_version.version_id,
        "report_id": "rep-rel-base",
        "score": 0.62,
        "count": 2,
        "tags": {},
        "samples": release_baseline_samples,
    }
    rel_sel_report = {
        "suite_id": suite_id,
        "split": "release",
        "version_id": evolved_version.version_id,
        "report_id": "rep-rel-sel",
        "score": 0.88,
        "count": 2,
        "tags": {},
        "samples": release_evolved_samples,
    }
    studies.report(scope, rel_base_report)
    studies.report(scope, rel_sel_report)

    result = {
        "selected_version": evolved_version.version_id,
        "gate": {
            "passed": True,
            "gain": 0.26,
            "reasons": ["Paired release gain +0.26 meets target threshold (0.85)."],
        },
        "reports": {
            "search": {
                "baseline": {
                    "suite_id": suite_id,
                    "split": "search",
                    "version_id": base_version.version_id,
                    "report_id": "rep-search-base",
                    "score": 0.62,
                    "count": 2,
                    "tags": {},
                },
                "selected": {
                    "suite_id": suite_id,
                    "split": "search",
                    "version_id": evolved_version.version_id,
                    "report_id": "rep-search-sel",
                    "score": 0.86,
                    "count": 2,
                    "tags": {},
                },
            },
            "selection": {
                "baseline": {
                    "suite_id": suite_id,
                    "split": "selection",
                    "version_id": base_version.version_id,
                    "report_id": "rep-sel-base",
                    "score": 0.62,
                    "count": 1,
                    "tags": {},
                },
                "selected": {
                    "suite_id": suite_id,
                    "split": "selection",
                    "version_id": evolved_version.version_id,
                    "report_id": "rep-sel-sel",
                    "score": 0.88,
                    "count": 1,
                    "tags": {},
                },
            },
            "release": {
                "baseline": {
                    "report_id": rel_base_report["report_id"],
                    "score": 0.62,
                    "count": 2,
                    "tags": {},
                },
                "selected": {
                    "report_id": rel_sel_report["report_id"],
                    "score": 0.88,
                    "count": 2,
                    "tags": {},
                },
            },
        },
        "method": {
            "implementation": "gepa",
            "stop_reason": "target_score_reached",
            "history": [
                {"round": 0, "label": "Base", "selection_score": 0.62},
                {"round": 1, "label": "E1", "selection_score": 0.71},
                {"round": 2, "label": "E2", "selection_score": 0.77},
                {"round": 3, "label": "E3", "selection_score": 0.84},
                {"round": 4, "label": "Release", "selection_score": 0.88},
            ],
        },
        "usage": {"model_calls": 18, "input_tokens": 14200, "output_tokens": 3640, "total_tokens": 17840, "evaluations": 9},
    }
    studies.update_study(
        scope,
        record["id"],
        "seed-demo",
        gen,
        status="completed",
        usage=result["usage"],
        result=result,
    )
    return record["id"]


async def seed_workspace(
    workspace: Path,
    *,
    reset: bool = False,
    pause_at_gate: bool = False,
    seed_study: bool = True,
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

    # 2. Register project in projects.sqlite with clean 3-stage layout & groups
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

    # 3. Execute a genuine multi-take run through Runtime -> SQLiteJournal
    journal = SQLiteJournal(workspace / "runs.sqlite")
    scope = Scope(spec.id)
    existing_runs = journal.list(scope)
    if existing_runs:
        run_id = existing_runs[0]["run_id"]
    else:
        crew = ScriptedCrewProvider(spec.id)
        tools = _make_demo_render_tool(spec.id)
        runtime = Runtime(
            {"main": crew, "artist": crew, "vision": crew},
            tools,
            journal=journal,
            allow_writes=True,
        )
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

    # 4. Seed real Director RSI study (`0.62 -> 0.88`) and register eval-suite
    study_id = _seed_director_rsi_study(workspace, spec, compiled) if seed_study else ""
    return {"workspace": str(workspace), "project_id": spec.id, "run_id": run_id, "study_id": study_id}


def main():
    parser = argparse.ArgumentParser(description="Seed an offline-replayable Film Studio workspace")
    parser.add_argument("--workspace", default=".evosprig/film-demo")
    parser.add_argument("--reset", action="store_true", help="Recreate workspace from scratch")
    parser.add_argument("--pause-at-gate", action="store_true", help="Leave the run paused at human_gate for live approval")
    args = parser.parse_args()
    summary = asyncio.run(seed_workspace(Path(args.workspace), reset=args.reset, pause_at_gate=args.pause_at_gate))
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

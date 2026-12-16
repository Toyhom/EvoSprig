"""End-to-end verification of examples/film-studio and its offline demo seed."""

from __future__ import annotations

import re
import sys
from pathlib import Path

import httpx

from evosprig.server.app import create_app

ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "examples" / "film-studio"


async def test_film_studio_seed_serves_modeler_previs_revision_run_and_rsi_diff(tmp_path):
    sys.path.insert(0, str(EXAMPLE))
    try:
        import seed_demo

        summary = await seed_demo.seed_workspace(tmp_path, reset=True)
    finally:
        sys.path.remove(str(EXAMPLE))

    assert summary["project_id"] == "film-studio"
    run_id = summary["run_id"]
    study_id = summary["study_id"]

    app = create_app(tmp_path)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://localhost"
    ) as client:
        runs = (await client.get("/api/projects/film-studio/runs")).json()
        assert len(runs) == 1
        run = runs[0]
        assert run["run_id"] == run_id
        assert run["status"] == "succeeded"

        # Verify Modeler outputs 3D white-box previs reference
        modeler = (await client.get(f"/api/runs/{run_id}/nodes/graph/modeler")).json()
        assert modeler["status"] == "succeeded"
        assert modeler["output"]["previs"]["uri"].endswith("/previs-blockout.png")

        # Verify both Take 1 (rejected 0.64) and Take 2 (approved 0.92) executed in the loop
        rev1 = (
            await client.get(f"/api/runs/{run_id}/nodes/graph/production_loop/iteration-0/reviewer")
        ).json()
        rev2 = (
            await client.get(f"/api/runs/{run_id}/nodes/graph/production_loop/iteration-1/reviewer")
        ).json()
        assert rev1["output"]["accepted"] is False
        assert rev1["output"]["score"] == 0.64
        assert rev2["output"]["accepted"] is True
        assert rev2["output"]["score"] == 0.92

        # Verify media endpoint serves 3D white-box previs, render frames, and final MP4
        for fname, mime in [
            ("previs-blockout.png", "image/png"),
            ("take1-frame.png", "image/png"),
            ("take2-frame.png", "image/png"),
            ("poster.png", "image/png"),
            ("final-cut.mp4", "video/mp4"),
        ]:
            resp = await client.get(f"/api/projects/film-studio/media/{fname}")
            assert resp.status_code == 200
            assert resp.headers["content-type"] == mime
            assert len(resp.content) > 1000

        # Verify real Director RSI study and server-computed prompt diff
        studies = (await client.get("/api/projects/film-studio/studies")).json()
        assert len(studies) == 1
        assert studies[0]["id"] == study_id
        assert studies[0]["status"] == "completed"
        comp = (
            await client.get(f"/api/projects/film-studio/studies/{study_id}/comparison")
        ).json()
        assert comp["candidate_changed"] is True
        assert "director" in comp["resource_changes"]
        assert "safe-zone" in comp["resource_changes"]["director"]["after"]


async def test_film_studio_seed_pause_at_gate_exposes_human_approval(tmp_path):
    sys.path.insert(0, str(EXAMPLE))
    try:
        import seed_demo

        summary = await seed_demo.seed_workspace(tmp_path, reset=True, pause_at_gate=True)
    finally:
        sys.path.remove(str(EXAMPLE))

    app = create_app(tmp_path)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://localhost"
    ) as client:
        run = (await client.get(f"/api/runs/{summary['run_id']}")).json()
        assert run["status"] == "waiting_input"
        assert len(run["waiting"]) == 1
        assert run["waiting"][0]["path"] == "graph/human_gate"
        assert run["waiting"][0]["kind"] == "human"


def test_film_studio_contains_no_forbidden_terms():
    forbidden = re.compile(
        r"(code2video|code[-_\s]to[-_\s]video|代码生成视频|gpt[-.\s]?6\.?3|\bgpt\b|\bastra\b|\bopenai\b|\bswarm\b)",
        re.IGNORECASE,
    )
    for path in EXAMPLE.rglob("*"):
        if (
            not path.is_file()
            or path.suffix.lower() in {".png", ".mp4", ".pyc"}
            or "__pycache__" in path.parts
        ):
            continue
        text = path.read_text(encoding="utf-8")
        match = forbidden.search(text)
        assert match is None, f"Unexpected forbidden term {match.group(0)!r} in {path}"

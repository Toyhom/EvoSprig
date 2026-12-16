"""Local external-job render worker for Film Studio."""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import os
import re
import secrets
import shutil
import sqlite3
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from render import ensure_demo_assets, render_blockout_previs, render_keyframe

_SHA256 = re.compile(r"^[a-f0-9]{64}$")


def _png_data_uri(path: Path) -> str:
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def create_renderer(state: Path, artifacts: Path, token: str, base_url: str = "http://127.0.0.1:18890"):
    state, artifacts = Path(state), Path(artifacts)
    state.mkdir(parents=True, exist_ok=True)
    artifacts.mkdir(parents=True, exist_ok=True)
    if not token:
        raise ValueError("EVOSPRIG_RENDER_TOKEN must be set")
    database = state / "jobs.sqlite"

    def connect():
        db = sqlite3.connect(database, timeout=30)
        db.row_factory = sqlite3.Row
        return db

    with connect() as db:
        db.execute(
            "CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, payload TEXT NOT NULL, status TEXT NOT NULL, output TEXT)"
        )

    async def process_job(job_id: str, payload: dict):
        shot_package = payload.get("shot_package") or {}
        storyboard = payload.get("storyboard") or {}
        take = int(shot_package.get("take") or 1)
        revised = take >= 2 or bool(shot_package.get("applied_fixes"))
        previs_name = f"{job_id}-previs.png"
        frame_name = f"{job_id}-take{take}.png"
        previs_path = artifacts / previs_name
        frame_path = artifacts / frame_name
        render_blockout_previs(previs_path)
        render_keyframe(
            frame_path,
            take=take,
            title=str(storyboard.get("title") or "WATERFRONT CAMPUS WALKTHROUGH")[:36].upper(),
            caption=str(shot_package.get("summary") or "3D render pass")[:56],
            revised=revised,
        )
        demo = ensure_demo_assets()
        clip_name = f"{job_id}-cut.mp4"
        clip_path = artifacts / clip_name
        if demo["film"].exists():
            shutil.copy2(demo["film"], clip_path)
        result = {
            "job_id": job_id,
            "duration_seconds": 60,
            "film": {
                "uri": f"{base_url.rstrip('/')}/artifacts/{clip_name}",
                "media_type": "video/mp4",
                "poster": f"{base_url.rstrip('/')}/artifacts/{frame_name}",
                "label": f"Take {take} · Cut",
            },
            "frames": [
                {
                    "uri": f"{base_url.rstrip('/')}/artifacts/{previs_name}",
                    "media_type": "image/png",
                    "label": "3D Previs · White-Box Blockout",
                },
                {
                    "uri": f"{base_url.rstrip('/')}/artifacts/{frame_name}",
                    "media_type": "image/png",
                    "label": f"Take {take} · Render Frame",
                },
            ],
            "review_images": [
                {
                    "uri": _png_data_uri(previs_path),
                    "media_type": "image/png",
                    "label": "3D White-Box Blockout",
                },
                {
                    "uri": _png_data_uri(frame_path),
                    "media_type": "image/png",
                    "label": f"Take {take} Render",
                },
            ],
            "metrics": {"take": take, "revised": revised, "resolution": "1280x720"},
        }
        with connect() as db:
            db.execute(
                "UPDATE jobs SET status='succeeded', output=? WHERE id=?",
                (json.dumps(result), job_id),
            )

    @asynccontextmanager
    async def lifespan(_app):
        yield

    app = FastAPI(lifespan=lifespan)

    @app.middleware("http")
    async def auth(request: Request, call_next):
        if request.url.path not in {"/health"} and not request.url.path.startswith("/artifacts/"):
            if not secrets.compare_digest(request.headers.get("authorization", ""), "Bearer " + token):
                return JSONResponse({"detail": "authentication required"}, status_code=401)
        return await call_next(request)

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.get("/artifacts/{filename}")
    async def artifact(filename: str):
        if not re.fullmatch(r"[A-Za-z0-9._-]+", filename):
            raise HTTPException(404, "artifact not found")
        target = (artifacts / filename).resolve()
        if target.parent != artifacts.resolve() or not target.is_file():
            raise HTTPException(404, "artifact not found")
        return FileResponse(target)

    @app.post("/jobs")
    async def submit(request: Request):
        key = request.headers.get("idempotency-key", "")
        if not _SHA256.fullmatch(key):
            raise HTTPException(422, "a SHA-256 idempotency-key is required")
        body = await request.json()
        with connect() as db:
            existing = db.execute("SELECT * FROM jobs WHERE id=?", (key,)).fetchone()
            if existing:
                return {"job_id": key, "status": existing["status"], "output": json.loads(existing["output"]) if existing["output"] else None}
            db.execute("INSERT INTO jobs VALUES (?, ?, 'pending', NULL)", (key, json.dumps(body)))
        asyncio.create_task(process_job(key, body))
        return {"job_id": key, "status": "pending"}

    @app.get("/jobs/{job_id}")
    async def poll(job_id: str):
        with connect() as db:
            row = db.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
        if not row:
            raise HTTPException(404, "job not found")
        return {
            "job_id": job_id,
            "status": row["status"],
            "output": json.loads(row["output"]) if row["output"] else None,
        }

    return app


def main():
    parser = argparse.ArgumentParser(description="Run local Film Studio render worker")
    parser.add_argument("--state", default=".evosprig/film-renderer")
    parser.add_argument("--artifacts", default=".evosprig/film-artifacts")
    parser.add_argument("--port", type=int, default=18890)
    args = parser.parse_args()
    import uvicorn

    app = create_renderer(
        Path(args.state),
        Path(args.artifacts),
        os.environ.get("EVOSPRIG_RENDER_TOKEN", "local-render-token"),
        base_url=f"http://127.0.0.1:{args.port}",
    )
    uvicorn.run(app, host="127.0.0.1", port=args.port)


if __name__ == "__main__":
    main()

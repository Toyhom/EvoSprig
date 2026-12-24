<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero.svg" />
  <img src="docs/assets/hero.svg" alt="EvoSprig — Build agents that grow" width="880" />
</picture>

**An open-source framework for self-evolving agents.**

[![CI](https://github.com/Toyhom/EvoSprig/actions/workflows/ci.yml/badge.svg)](https://github.com/Toyhom/EvoSprig/actions/workflows/ci.yml)
[![Python](https://img.shields.io/badge/python-3.12%2B-3776AB)](https://www.python.org/)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

**English** · [简体中文](README.zh-CN.md)

[**Desktop**](docs/desktop.md) · [Tutorials](docs/tutorials/README.md) · [Quickstart](docs/quickstart.md) · [Examples](examples/README.md) · [Evolution](docs/evolution.md) · [Documentation](docs/README.md) · [Research references](docs/references.md)

</div>

## News

- **2026-11-06** · **[Desktop Studio](docs/desktop.md) and a broader development workflow** — Windows, macOS and Linux clients; scoped self-evolution; updatable RAG libraries and shared memory; three [hands-on tutorials](docs/tutorials/README.md).
- **2026-11-04** · **[ComfyUI workflows](docs/comfyui.md)** — import workflow JSON, edit and debug its tool nodes on the canvas, and export back to ComfyUI.
- **2026-11-04** · **[Episode Studio](examples/episode-studio/)** — a multi-agent production team that turns stories into animated films, with a recurring cast and automatic shot review.
- **2026-11-02** · EvoSprig is open source: a platform for building and evolving agent applications with Python or a visual canvas.

Build agents with Python or a visual canvas, then improve their behavior automatically on your own tasks. EvoSprig combines multi-agent workflows, tools, persistent memory and **controlled self-improvement (RSI)**: generate candidate versions, evaluate the running application, compare results and enable a version. Export your application to run independently.

[![Watch EvoSprig: applications, visual development and self-evolution](docs/assets/evosprig-demo.jpg)](https://cdn.jsdelivr.net/gh/Toyhom/EvoSprig@ef7513c90ef7bb54892f6e8bbfd7bee2e830447d/docs/assets/evosprig-demo.mp4)

[English narration](https://cdn.jsdelivr.net/gh/Toyhom/EvoSprig@ef7513c90ef7bb54892f6e8bbfd7bee2e830447d/docs/assets/evosprig-demo.mp4) · [中文配音](https://cdn.jsdelivr.net/gh/Toyhom/EvoSprig@ef7513c90ef7bb54892f6e8bbfd7bee2e830447d/docs/assets/evosprig-demo-zh.mp4)

## What will you build?

<table>
<tr>
<td width="50%" valign="top">
<a href="examples/episode-studio/"><img src="examples/episode-studio/assets/chapter-two.jpg" alt="An animated scene with dialogue from Episode Studio" width="100%" /></a><br>
<b><a href="examples/episode-studio/">Episode Studio</a></b><br>
Turn a chapter into an animated episode. Agents write the script, cast voices and check each shot for continuity, requesting retakes when needed.
</td>
<td width="50%" valign="top">
<a href="examples/film-studio/"><img src="examples/film-studio/assets/poster.png" alt="A waterfront scene approved in Film Studio" width="100%" /></a><br>
<b><a href="examples/film-studio/">Film Studio</a></b><br>
A multi-agent crew built entirely in EvoSprig turns a brief into a storyboard, previews scenes in 3D and reviews the shots. You approve the cut or request changes.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<a href="examples/rai-manipulation/"><img src="examples/rai-manipulation/assets/sorting.webp" alt="RAI manipulation (EvoSprig)" width="100%" /></a><br>
<b><a href="examples/rai-manipulation/">RAI manipulation (EvoSprig)</a></b><br>
See the scene. Move the objects. Check the result.<br>
<sub>Original: <a href="https://github.com/RobotecAI/rai">RAI</a></sub>
</td>
<td width="50%" valign="top">
<a href="examples/cowork/"><img src="examples/cowork/assets/workspace.png" alt="CoworkOS (EvoSprig)" width="100%" /></a><br>
<b><a href="examples/cowork/">CoworkOS (EvoSprig)</a></b><br>
A team that plans, writes and works with you.<br>
<sub>Original: <a href="https://github.com/RUC-NLPIR/CoworkOS">CoworkOS</a></sub>
</td>
</tr>
</table>

<details>
<summary>Browse the full application index</summary>

| Build an agent that… | Start here |
| --- | --- |
| Directs an animated story with dialogue | **[Episode Studio](examples/episode-studio/)** — a shared cast, connected shots and automatic retakes |
| Previews a short film in 3D before rendering | **[Film Studio](examples/film-studio/)** — multi-agent storyboarding, visual review and human approval |
| Repairs code and returns a tested patch | **[Super-agent (EvoSprig)](examples/repository-agent/)** — a repository team based on [DeepSeek's Super-agent](https://github.com/deepseek-ai/dsh-superagent-prototype) |
| Turns a story into a film | **[VideoClaw (EvoSprig)](examples/video-studio/)** — characters, scenes and a finished cut ([original VideoClaw](https://github.com/HITsz-TMG/VideoClaw)) |
| Works with you on a project | **[CoworkOS (EvoSprig)](examples/cowork/)** — specialist teams and shared documents ([original CoworkOS](https://github.com/RUC-NLPIR/CoworkOS)) |
| Sees a scene and controls a robot arm | **[RAI manipulation (EvoSprig)](examples/rai-manipulation/)** — visual planning, pick-and-place and task checks ([original RAI](https://github.com/RobotecAI/rai)) |
| Builds a business sandbox for agent development | **[Industry environment builder](examples/industry-environment-builder/)** — procedures, tools, data and business-state checks |
| Tailors a resume and runs interview practice | **[Career coach](examples/career-coach/)** — job fit, application materials and feedback |
| Writes a Xiaohongshu post from your notes | **[Xiaohongshu Studio](examples/xiaohongshu-studio/)** — reader angles, style examples and guided revisions |
| Produces editable office files | **[Office deliverables](examples/office-deliverables/)** — spreadsheet, brief and slides from one table |
| Designs and tests a small circuit | **[Circuit Lab](examples/circuit-lab/)** — netlists, ngspice waveforms and measured targets |
| Drafts a useful buyer follow-up | **[Trade follow-up](examples/trade-followup/)** — customer history, product facts and reviewed drafts |
| Draws a complete comic page | **[Comic Studio](examples/comic-studio/)** — shared cast, panel review and page layout |
| Turns one announcement into a content campaign | **[Content studio](examples/content-studio/)** — parallel channels and shared editing skills |
| Teaches a topic and reviews your answers | **[Study coach](examples/study-coach/)** — lessons, exercises and personal feedback |
| Turns a brief into a working web app | **[Software team](examples/software-team/)** — design, implementation, browser checks and repair |
| Runs Python and explains your data | **[Data Interpreter](examples/data-interpreter/)** — files, calculations and charts |
| Helps you make a difficult decision | **[Decision room](examples/debate/)** — opposing arguments, rebuttals and a moderated recommendation |
| Reads receipts and checks expenses | **[Receipt assistant](examples/receipt-assistant/)** — OCR, structured extraction and policy review |
| Researches a question with a team | **[Research team](examples/research-team/)** — parallel investigation, sources and editorial approval |
| Organizes the rest of your work | **[Meetings](examples/meeting-assistant/)** · **[Books](examples/book-studio/)** · **[Travel](examples/travel-planner/)** |

Also explore **[SQL analysis](examples/data-analyst/)**, **[document chat](examples/document-chat/)**, **[customer support](examples/customer-support/)** and **[personal memory](examples/personal-memory/)**.

</details>

[Explore the gallery](examples/README.md) · [Build Comic Studio in ten minutes](docs/tutorials/comic-studio.md) · [Industry environment guide](docs/industry-environments.md)

## Why EvoSprig?

<img src="docs/assets/capabilities.svg" alt="23 self-evolution strategies, memory policies, tool integrations and application evaluation" width="100%" />

- **Self-evolving agents, under your control.** 23 training-free strategies across 21 method families, including SkillOpt, ADAS, ModularRSI, DarwinX and Arbor. Evolve prompts, skills, harnesses, workflows and code. Choose the resources, budget and release criteria.
- **Evaluation that fits your application.** Start with task inputs and an LLM judge, or bring reference answers, business checks and a sandbox. Score outputs, steps, tools and environment outcomes.
- **Code and canvas, one application.** Build typed workflows with parallel agents, dynamic map, loops and human approvals. Organize large teams with nested groups and edit executable subflows.
- **Build the environment as well as the agent.** Turn a finance, government or manufacturing scenario into schemas, procedures, tools and data drafts. Connect the validated business sandbox to task evaluation and self-evolution. [Get started](docs/industry-environments.md).
- **Knowledge that stays current.** Import PDFs, Word files and scans; combine keyword and vector retrieval. Let customers update the deployed knowledge library. Add scoped facts, shared context and persistent memory. [Build a RAG application](docs/tutorials/rag-development.md).
- **Tools for real work.** Vision inputs, MCP, HTTP, SQL and Python plugins; optional code execution, browser checks and OCR; read-only concurrency and recoverable tool feedback.
- **Run, recover and ship.** Checkpoints and external job receipts preserve progress. Export standalone Python, HTTP applications or container build projects.

## How it fits together

<img src="docs/assets/architecture.svg" alt="EvoSprig architecture: authoring, AgentSpec, durable runtime, tools and memory, evaluation, controlled evolution and release" width="100%" />

Build the application on the canvas or in Python; both produce the same versioned **AgentSpec**. The runtime coordinates agents, tools and shared memory, saving progress for debugging and recovery. Evaluation feeds real tasks and outcomes into controlled evolution, which changes selected resources or workflow settings; compare the candidates, enable a version and export the application. ComfyUI graphs can join the workflow as editable tools and be exported back to ComfyUI.

## Get started

**Desktop:** [Windows, macOS and Linux](docs/desktop.md) · **Web:** run Studio in your browser.

Requires **Python 3.12+**. Studio also requires **Node.js 20+**.

```bash
git clone https://github.com/Toyhom/EvoSprig.git
cd EvoSprig
python -m pip install -e '.[server,evolution,mcp]'

# Run your first workflow without an API key.
evosprig run examples/hello/agent.yaml --input '{"question":"Hello"}' --mock

# Open Studio.
npm --prefix apps/studio ci
npm --prefix apps/studio run build
evosprig serve --project examples/hello/agent.yaml \
  --studio-dir apps/studio/dist --workspace .evosprig
```

Open **http://127.0.0.1:18766**. Studio starts in English; switch to **中文** in the sidebar. Your language preference is saved in the browser.

For live models, configure environment-based credentials in a [deployment profile](examples/deployment.example.yaml). Follow the [quickstart](docs/quickstart.md) for model connections and export.

## Self-improvement you can see

Build your agent, add task inputs, select the resources to change and choose an algorithm. EvoSprig writes candidates and runs your application to compare them. Review the prompt or skill changes alongside the outputs, then enable your chosen version. [Configure your first improvement](docs/agent-resources.md#improve-selected-resources).

<img src="examples/study-coach/assets/evolution.png" alt="Study coach: original answer, automatically edited skills and improved answer on the same task" width="100%" />

In the **[study coach](examples/study-coach/)**, one Self-Refine round changed two shared skills so exercises and feedback stay tied to the supplied lesson. The page shows the actual edits and answers, using tasks adapted from GSM8K.

Explore the **[book-writing comparison](examples/book-studio/)** and **[document-answering comparison](examples/document-chat/)** to see prompt changes and selected outputs. Each page shows what changed and how it affected the answer.

Bring your own inputs to **[LLM-as-judge](docs/evaluation.md)**, or connect your evaluator. The **[method guide](docs/evolution.md)** explains which feedback each strategy uses.

## Documentation

Follow the [tutorials](docs/tutorials/README.md) to build your first application. Use the [reference](docs/README.md#reference) to look up models, tools, memory, evaluation and deployment. Both are available in [Chinese](docs/zh-CN/README.md).

**[Build applications: canvas and Python](docs/build-applications.md)** · **[Extend the framework](docs/extend-framework.md)** · **[Add an evolution algorithm](docs/optimizer-plugins.md)**

[Workflows and architecture](docs/architecture.md) · [Memory](docs/memory.md) · [Tools and MCP](docs/tools.md) · [Durable execution](docs/durable-runtime.md) · [Deployment](docs/deployment.md) · [Roadmap](docs/roadmap.md)

## Contributing

Bug reports, example applications and integrations are welcome. Read the [contributing guide](CONTRIBUTING.md) to run checks and submit a change.

## License

[Apache-2.0](LICENSE).

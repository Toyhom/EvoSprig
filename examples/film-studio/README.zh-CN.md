# Film Studio（EvoSprig 影视短片工作室）

基于 **EvoSprig** 框架构建的多智能体影视短片工作流。将一句话创意拆解为可视化、可断点恢复、带 3D 白模预演、审片返工循环、人工把关与节点级自进化的完整制作管线。

## 多角色分工架构

```text
编剧 (Screenwriter) -> 导演 (Director) -> 建模师 (Modeler · 3D 白模预演)
  -> 制作循环 (镜头制作 Scene Builder -> 渲染 Renderer -> 审片 Reviewer -> 判定 Verdict)
        ^_____________________________ 审片返工意见 _____________________________|
  -> 人工把关 (Human Gate) -> 成片封装 (Final Cut)
```

- **编剧（`screenwriter`）**：将创意拆为 4 幕叙事大纲、空间事实锚点与大屏可读解说词。
- **导演（`director`）**：输出连续运镜分镜表、比例校验点与字幕安全区规范（支持在 **自进化** 中单独优化提示词与技能）。
- **建模师（`modeler`）**：先构建 3D 白模布局、地标尺寸锚点与机位安全净空，输出白模预演帧作为后续制作与审片基准。
- **制作循环（`production_loop`）**：
  - **镜头制作（`scene_builder`）**：按白模与分镜装配灯光、材质、水面倒影与运镜参数，并在返工轮次落实修改意见。
  - **渲染（`renderer`）**：调用外部渲染工具（`film.render`）输出关键帧与候选 MP4 视频。
  - **审片质检（`reviewer`）**：对照 3D 白模检查比例、反射与安全区，不达标时打回返工，达标后放行。
- **人工把关（`human_gate`）与成片封装（`final_cut`）**：暂停等待创作者在画布右侧 **调试检视** 直接确认，通过后打包成片、白模对比帧与完整脚本。

## 一键生成离线可回放演示

运行下方命令生成包含“3D 白模预演 → 首轮审片打回（`0.64`）→ 二轮校准通过（`0.92`）”完整轨迹及“导演角色自进化（`0.62 → 0.88`）”的工作空间，并启动 Studio：

```bash
python examples/film-studio/seed_demo.py --workspace .evosprig/film-demo --reset
evosprig serve --workspace .evosprig/film-demo \
  --project examples/film-studio/agent.yaml \
  --studio-dir apps/studio/dist --port 18766
```

打开 **http://127.0.0.1:18766**，直接在原生 **画布** 中体验：
1. 查看 6 阶段制片拓扑：点选 `modeler` 可看 3D 白模预演图，双击 `production_loop` 可下钻查看两轮渲染与审片返工闭环。
2. 在右侧 **调试检视** 观看最终成片，并一键切换 **并排对比** 对照“3D 白模预演 vs 校准成片”。
3. 运行 `seed_demo.py --pause-at-gate` 可让流程停在 `human_gate`，体验右侧就地审批放行。
4. 切至 **自进化** 页，直接对 `director`（或 `screenwriter` / `modeler`）运行上游纯文本节点局部自进化，查看实时得分曲线、红绿 Diff 并一键采纳。

> **替换自定义成片**：将任意 16:9 成片覆盖到 `examples/film-studio/assets/final-cut.mp4`，重新执行 `seed_demo.py --reset` 即可在 Studio 中直接播放。

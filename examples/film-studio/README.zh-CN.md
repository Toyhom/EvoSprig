# Film Studio（EvoSprig 影视短片工作室）

基于 **EvoSprig** 框架构建的多智能体影视短片工作流。将一句话创意拆解为可视化、可断点恢复、带 3D 白模预演、多模态视觉审片、人工打回返工闭环与上游节点局部自进化的完整制作管线。

## 多角色分工架构（紧凑 2×3 画布）

```text
第一行：编剧 (Screenwriter) -> 导演 (Director) -> 建模师 (Modeler · 3D 白模预演)
                                                     |
第二行：制作与审片循环 (镜头制作 Scene Builder -> 渲染 Renderer -> 视觉审片 Reviewer -> 达标判定 -> 人工审片 Human Gate[批准/打回] -> 汇合)
         -> 放行判定 (Approval Gate) -> 成片封装 (Final Cut)
```

- **编剧（`screenwriter`）**：将创意拆为 4 幕叙事大纲、空间事实锚点与大屏可读解说词。
- **导演（`director`）**：输出连续运镜分镜表、总时长配比、核心地标锚点与字幕安全区规范（支持在 **自进化** 页跳过下游渲染写工具直接优化）。
- **建模师（`modeler`）**：先构建 3D 白模布局、地标尺寸锚点与机位安全净空，输出白模预演帧作为后续制作与审片基准。
- **制作与审片循环（`production_loop`）**：
  - **镜头制作（`scene_builder`）**：按白模与分镜装配灯光、材质与运镜参数，并在返工轮次落实审片或人工修改意见。
  - **渲染（`renderer`）**：调用外部渲染工具（`film.render`）输出关键帧、多模态审片图像（`review_images`）与候选 MP4 视频。
  - **视觉审片（`reviewer`）**：通过 EvoSprig 原生 `image_inputs` 协议看图审片，不达标时打回返工，达标后进入人工审片。
  - **人工审片（`human_gate`）**：暂停并在画布右侧 **调试检视** 呈现“批准成片 / 打回修改”双动作卡；选“打回修改”会携带人工意见重新进入制作循环（受循环上限约束）。
- **放行判定（`approval_gate`）与成片封装（`final_cut`）**：仅在人工批准后输出 `final_cut`；若达到返工上限仍未批准，`final_cut` 自动跳过，不会误标成片交付成功。

## 离线流程回放与真实模型自进化

生成包含“3D 白模预演 → 首轮审片打回（`0.64`）→ 二轮校准通过（`0.92`）”的离线流程演示工作空间（仅预置真实 `eval-suite.json`，不含手工伪造进化分）：

```bash
python examples/film-studio/seed_demo.py --workspace .evosprig/film-demo --reset
evosprig serve --workspace .evosprig/film-demo \
  --project examples/film-studio/agent.yaml \
  --studio-dir apps/studio/dist --port 18766
```

- 加 `--pause-at-gate` 可让流程停在 `human_gate`，在 Studio 右侧 **调试检视** 直接点击“批准成片”体验跨进程断点续跑。
- 填入真实 API Key 后，可一键实跑上游 `director` 节点的真实模型自进化（只调用上游 `main` 模型，自动跳过下游渲染写工具与视觉模型）：

```bash
export DEEPSEEK_API_KEY="你的API密钥"
python examples/film-studio/seed_demo.py --workspace .evosprig/film-demo --reset --run-live-evolution
```

> **替换自定义成片**：将任意 16:9 成片覆盖到 `examples/film-studio/assets/final-cut.mp4`，重新执行 `seed_demo.py --reset` 即可在 Studio 中直接播放。

# Rolling Sky 12关淘汰赛（Algodoo 原版 1:1 复刻）

在线试玩（GitHub Pages）：https://bigsuperplum.github.io/algodoo-rolling-sky-2022/

基于原始 Algodoo 场景 `Rolling Sky12关淘汰赛.phz`（bigsuperplum / algoboxID 223739）的纯前端 Web 复刻工程，使用 **TypeScript + Vite + Matter.js + poly-decomp + HTML5 Canvas 2D** 实现，支持桌面端与手机端响应式游玩。

## 核心特性
- **原版关卡 1:1 还原**：完整还原全部 12 个主题关卡（山丘、天空、森林、幻想、火山、沙漠、沙漠2、城市、科技、俄罗斯方块1、俄罗斯方块2、电子迷宫）及恭喜通关界面，共 444 个实体、11 个电机铰链摆锤/摆杆、9 束激光与 57 张原始贴图 + 13 张居中球头像。
- **物理与节奏优化**：
  - 修正 Matter.js 滚动切向有效质量与静摩擦焊死问题，匹配 Algodoo 真实斜坡滚落与弹性手感；
  - 补全原版彩色轨迹拖尾、顶层高对比度 3.0s 关间开闸倒计时徽章、第 11 关推进节奏优化与防卡保护；
  - 自动归零全部关卡计数与机关变量（`g6..g17`、`tetris1`、`tetris2`、`red`、`blue`），支持 0.2× ~ 10.0× 无级变速滑条与实时排名。
- **全端响应式布局**：桌面端居中主塔 + 右侧常驻实时排行；平板与手机端自动切换为顶部精简胶囊栏、抽屉式排行榜、双行触控底栏，并支持单指拖拽与双指捏合缩放。

## 本地开发与构建
```bash
npm install
npm run dev      # 开发预览（端口 5174）
npm run build    # TypeScript 检查 + 生产打包至 dist/
npm run preview  # 预览生产构建
```

## GitHub Pages 自动部署
本仓库已内置 [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml)，推送至 `main` 分支后由 GitHub Actions 自动构建并部署 `dist/` 至 GitHub Pages。

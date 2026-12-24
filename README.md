# site/ — 公开 GitHub Pages 仓库

> 中国高校发展史 · 站点产物（**GitHub Pages 公开**）

由 `code/` 构建流水线生成：
- `index.html` + `assets/` —— 前端构建产物（`npm run build` 输出到此目录）
- `data/universities.json` / `data/events.json` —— 站点可视化数据（公开）

## 部署（future，需用户确认后执行）
```bash
# 在 site/ 目录
git add .
git commit -m "deploy: build"
git push origin gh-pages   # 或主分支，取决于 Pages 设置
```
> 站点数据由 `code/data/*.csv` 经构建脚本转换而来，**请勿手工编辑 `data/*.json`**。

# AGENTS.md — dsh-auto-workspace-list

給接手這個工作區的 agent 的簡短指引。設計細節看 [docs/planning/2026-12-23-workspace-auto-promote-plan.md](docs/planning/2026-12-23-workspace-auto-promote-plan.md)。

## 這是什麼

DSH Host-only plugin 專案：當一個 Workspace 有 eligible Session 的 Agent 由 `idle` 變 `running`（包括 scheduled reminder、背景 job 等自動 wake），自動將該 Workspace 推到 Workspace list 最頂。

**v1 已於 2026-12-23 實作並安裝到 web profile（bundle `dsh-workspace-auto-promote` v0.1.0）。** 改動前先讀計劃及 git status；保留未提交的改動。

## 開工前

- 先讀計劃、`git status` 及最近 commit。
- 計劃 §8 的 v1 建議已經用戶「實作」指示採用；改行為前先回看計劃。
- 保留用戶或其他 agent 未提交的改動。

## 專案約定

- 工作語言：繁體中文，技術名詞可保留英文。
- 計劃文件：`docs/planning/YYYY-MM-DD-<name>.md`。
- 實作方向：DSH Host-only plugin；監聽 `agent/status`，經 `workspaceRegistry` 修改持久 order，不改 DOM。
- 對 DSH API 的假設以已安裝版本為準（撰寫計劃時為 `0.3.0-rc.4`）；改動前重新核實。
- 測試：`node --test test/*.test.mjs`。
- Git commit：簡短繁中標題；不要 commit `node_modules/`、log 或臨時檔。
- 修改本檔後檢查大小：`Get-Item AGENTS.md | Select-Object FullName, Length`，須 ≤ 65536 bytes。

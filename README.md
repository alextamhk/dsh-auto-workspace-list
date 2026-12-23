# dsh-workspace-auto-promote

DSH Host-only plugin：當一個 Workspace 內有 eligible Session 的 Agent 由 `idle` 轉 `running`，自動把該 Workspace 移到 Workspace list 最頂。

## 行為

- 監聽 Host 的 `agent/status`；任何 `idle → running` 都會觸發（包括 scheduled reminder、background job wakeup、goal round、subagent settlement、session auto-resume）。
- `SessionHeader.origin` 為 `subagent` 或 `side` 的 Session 預設不計；`rewind` 與普通 Session 照計。
- 在 `workspaceRegistry.archivedSessionIds` 內的 Session 不計；`Workspace.sessionIds` 仍會包含 archived id，所以要另行排除。
- 只用 `workspaceRegistry.insertBefore(workspaceId, currentFirstId)` 改 Host 的持久 Workspace 順序；不改 Session 順序、pin、archive、選取或 collapsed 狀態，也不寫 DOM。
- 已經在第一位 → 不寫入。Idle／cancel／error 不會將 Workspace 推返原位。手動拖動會保留，直到下一次 running transition。
- 多個 Workspace 同時開始 running 時，最新開始嗰個最終在頂（single-flight + latest-wins）。
- 排序寫入失敗（例如 Workspace 已被刪）只會 `ctx.logger.warn`，不會 retry，也沒有 UI 提示。

## 設定

在 plugin row 的 `config` 設 `includeHiddenSessions: true` 可將 subagent／side Session 也計入；預設 `false`。

## 檔案

- `index.js` — Host plugin 入口（`apply`、`Config`、`inject`）。
- `promote-queue.js` — single-flight、latest-wins 的推頂隊列。
- `eligibility.js` — Session eligibility 與 workspace 查找的 pure helpers。
- `cordis.patch.yml`、`locale/`、`docs/`、`icon.svg` — bundle patch、Plugin Manager metadata 與說明。

## 開發

```powershell
node --test test/*.test.mjs
```

安裝：經 DSH 的 Plugin Manager／`plugin_manager` `install_bundle` 安裝本目錄。


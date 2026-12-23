# DSH plugin：工作中的 Workspace 自動排到 Workspace list 頂部

- 日期：2026-12-23
- 狀態：**計劃中，未實作**（今次只新增這份規劃文件）
- 目標環境：DSH Web profile，Windows；已安裝的 DSH 為 `@deepseek-ai/dsh` **0.3.0-rc.4**
- 工作目錄：`C:\Projects\dsh-auto-workspace-list`

## 1. 目標

目前 Workspaces 側欄的順序由用戶手動拖動，順序會持久保存。當轉去另一個 workspace 開工時，要再手動將它拖到最頂。

寫一個本機 DSH plugin：**當一個 workspace 開始工作時，自動將該 workspace 移到 Workspace list 第一位**。不需要手動拖動、不需要重新整理頁面；Host 的 workspace order 是唯一權威，所以已打開的 DSH client 會經現有 workspace 更新流同步。

只改 top-level Workspace 的顯示順序。不改 session 在 workspace 內的順序或 pin、archive 狀態、title、collapsed 狀態、正在選中的 session，也不改 workspace 分組方式。

## 2. 「開始工作」的定義（v1 建議；實作前請確認）

v1 建議以 Host 的 Agent lifecycle 為準則：

> **任何一個屬於該 Workspace、而且 sidebar 可見的 Session，其 Agent 由 `idle` 變成 `running` 的一刻，就算是該 Workspace「開始工作」。**

- 對應 Host 事件 `agent/status`，只理 `status === 'running'`。
- 一個 workspace 可以有多個 session；任何一個新 run 開始都會觸發。
- 「可見」跟 sidebar 一致：`SessionHeader.origin` 是 `subagent` 或 `side` 的 session 不計；`rewind` 與普通 session 照計。已 archived 的 session 不計。
- **不觸發**：只點擊、打開、選中 session 或 workspace；只閱讀或複製；“頁面 reload”本身；idle 時收到 scheduled reminder 或 background job，但沒有 agent driver 正在跑。
- 工作完結（回到 `idle`）、取消或出錯時，**不**會把 workspace 推返原位。自動推頂後它會留在頂，直至另一個 workspace 開始工作，或用戶手動拖動。

> 注意：如果「工作」實際是指「一選中 / 打開該 workspace 或其中一個 session」，就要改由 Client 端觸發，因為選中狀態在 UI，不在 Host；詳見 §8。以下以「Agent running」為主方案。

## 3. 現有 DSH 機制（已查 0.3.0-rc.4 原始碼）

- `ctx.workspaceRegistry` 是 Host 的 workspace 權威來源。`list()` 按持久化的顯示順序返回；`insertBefore(id, beforeId)` 在同一個操作隊列中修改持久化的 order。**沒有 `beforeId` 是 append 到最尾，不是推頂**；所以「推頂」＝ `insertBefore(targetId, 當前第一個 id)`。
  - `@deepseek-ai/dsh-workspace/src/index.ts` 的 `list()` / `insertBefore()`；domain state 的 `workspaceIds` 是 authoritative order。
- 順序改動會經 storage domain 的 `domain/changed` 通知 `@deepseek-ai/dsh-api-workspace-controller` 的 `WorkspaceFeed`；Feed 發出 `{ type: 'order', workspaceIds }`，Client 的 `ClientWorkspaceModel` 收到後更新 sidebar。因此 plugin 只需改 Host order，**不需寫 DOM，也不需加 Client slot**。
  - `dsh-api-workspace-controller/src/feed.ts`、`src/client/model.ts`。
- Host 有 `agent/status` 事件，payload 是 `{ agent, status }`，`status` 為 `'idle' | 'running'`。`agent.session.id` 是 Session id；`Workspace.sessionIds` 包含該 workspace 的 Session ids。
  - `dsh-agent/src/runtime-types.ts`。
- Workspace 的 order 已由 workspace registry 持久化，所以 plugin 自己不需要新 storage；重新開啟頁面或重啟 DSH 之後，仍沿用最後寫入的 order。

## 4. 推薦方案：Host-only bundle

不新增 UI、不用 DOM MutationObserver；只做一個 Host plugin。

建議檔案佈局（**今次未建立**）：

```text
package.json            # dsh.bundle.patch、engines.dsh: ^0.3.0-rc.4
cordis.patch.yml        # insert 一條 plugin row
index.js                # apply(ctx, config)：訂閱 agent/status，接駁調度器
promote-queue.js        # 可獨立單元測試的 single-flight 推頂隊列
locale/en.json          # Plugin Manager 的 title / description
locale/zh.json
docs/DETAIL.md          # 功能、用法、限制
icon.svg
test/promote-queue.test.mjs
```

- Host-only：不需要 `client.js`，不 import React 或 client primitives。
- `export const inject = ['workspaceRegistry']`（如做 startup reconcile 才需要 `agents`），在 `apply(ctx, config)` 內用 `ctx.on('agent/status', ...)` 訂閱；用 `ctx.effect` / `ctx.on` 的 cleanup 確保 unload 時移除監聽及停止新工作。
- 按 DSH bundle 規範補齊 Plugin Manager display metadata（locale、detail、icon），並用 `engines.dsh: ^0.3.0-rc.4` 標明支援範圍。
- v1 的 `Config` 可以只有 `includeHiddenSessions`（boolean，預設 `false`；是否將 `subagent` / `side` session 也計算在內）。其他行為先固定，避免過多設定；日後有需要再擴充。

### 執行流程

1. 收到 `agent/status`，只理 `status === 'running'`。
2. 按 §2 過濾 session。用 `workspaceRegistry.list()` 找回 `workspace.sessionIds.includes(sessionId)` 的 workspace（一個 session 最多屬一個 workspace）。找不到就忽略。
3. 將 `workspaceId` 放入 plugin 內部的 pending intent；只有一個 drain worker，**latest intent wins**：drain 期間如有新 intent，就取代舊的 pending，不會並行寫入。
4. Worker 每次重新讀 `workspaceRegistry.list()`：
   - 目標已經是第一位 → 不寫入（no-op，避免多餘的 order event）。
   - 否則 `await workspaceRegistry.insertBefore(workspaceId, currentFirstWorkspaceId)`。
   - 寫完後如有 pending 就處理下一個；沒有就完。
5. Workspace 已刪除或 anchor 無效（`WorkspaceOrderInvalidError`）時，catch、記錄一次然後放棄該 intent，不讓它變成 unhandled rejection。沒有 polling，也不直接寫 storage。

示意用 pseudocode（不是實作）：

```js
let pending
let draining = false

function submit(workspaceId) {
  pending = workspaceId
  if (!draining) void drain()
}

async function drain() {
  draining = true
  try {
    while (pending !== undefined) {
      const id = pending
      pending = undefined

      const list = workspaceRegistry.list()
      if (list.length === 0 || list[0].id === id) continue

      try {
        await workspaceRegistry.insertBefore(id, list[0].id)
      } catch (error) {
        logOnce(error) // 例如 workspace 已被刪除；不重試
      }
    }
  } finally {
    draining = false
  }
}
```

### 併發 / 衝突規則

- **多個 workspace 同時 running**：哪個 session 最新由 `idle` → `running`，該 workspace 最終就在頂。必須用 single-flight + latest-wins；不要讓每個 event 各自 fire-and-forget，否則較晚的 event 可能因較早 event 的 await 而輸了順序。
- **用戶手動拖動**：手動排序應受尊重。Plugin 只在新一次 running transition 才再推；不會用 timer 或背景檢查「現在誰 running」去搶返。若拖動幾乎與 plugin 寫入同時，就由 registry 的 serialized queue 決定先後；plugin 不立刻 retry 去對抗手動排序。手動拖動後，同一工作如果沒有新的 running transition，就保持手動位置。
- **Idle**：沒有動作，留在頂，不返回原位。
- **啟動 / plugin reload**：建議 v1 不追補。已 running 的既有 agent 沒有可靠的「幾時開始」時間，安裝 plugin 時不應無故 reorder；只對之後發生的 idle → running 作出反應。此項可再確認。
- **Workspace 被刪 / 重建**：每次用 fresh list，找不到就 skip；新 id 當作另一個 workspace。
- **Plugin unload / disable**：移除 listener 及 pending，不再改 order；已改的 order 保留。重新 enable 不會回滾。

### 為何不用 Client-only 方案

UI 本身已有手動 drag，理論上 Client 可以監聽 running 狀態再 call remote，但那只在有開著的 tab 才運作，且狀態與 tab lifecycle 綁在一起。Host-only 方案一次服務所有 tabs、reconnect 後仍有效，亦沒有 React 重複 render 導致重複寫入的風險。

## 5. 不在 v1 範圍

- 不改 session 內部順序、pin session、archive / unarchive、rename、create / delete workspace 的邏輯。
- 不改 sidebar layout、tab、搜尋、collapsed 狀態、選中的 session。
- 不做手動「上移 / 下移 / 凍結」按鈕或 settings 頁；v1 只用 Plugin Manager 的 enable / disable。
- 不做自動 demotion、返回上一個位置、undo history。
- 不修改 DSH 安裝目錄或 profile 檔案；實作完成後才用正常的 bundle 安裝流程。

## 6. 測試與驗收

### 單元測試（用 fake registry / fake 事件驅動）

- 目標在第二位 → 呼叫 `insertBefore(target, 第一位)`，變成第一位。
- 已經在第一位 → 不呼叫 `insertBefore`。
- drain 期間再有新 running event → 最終在頂的是最新那個 workspace。
- `idle` 事件 → 不改順序；`subagent` / `side` / archived session → 預設不改順序。
- Workspace 不存在、或 insert 時失效 → 不拋出 event handler，不無限重試。
- 手動排序後沒有新 running transition → 不自動搶回頂。

### 整合 / 手動驗收

- A 在頂、B 在中間；在 B 的普通 session 發出訊息，Agent 開始 running → **B 自動到頂**，無需 reload，sidebar 立即跟隨。
- B 完成並回到 `idle` → B 仍在頂。
- 在 A 再開始新一輪 → A 到頂，B 變第二。
- 幾乎同時有兩個 workspace 開始 running → 最新開始的那個在頂；其他 running workspace 保留相對次序。
- 用戶手動將 C 拖到頂 → C 保持在頂，plugin 不會即刻將 B 搶回；B 下一次新 run 才會再推頂。
- 重新整理頁面 / 重啟 DSH → 最後的 order 保留。
- Disable plugin 後再開始新 run → 不再自動調序；enable 後下一次新 run 才生效。
- 所有已連線的 client 都看到同一順序。

## 7. 風險與限制

- `workspaceRegistry.insertBefore` 和 `agent/status` 是 DSH Host 的現有公共/半公共介面，沒有專門的 “workspace activated” hook。DSH 升級可能改變 API；用 `engines.dsh: ^0.3.0-rc.4` 標明支援的版本，升級 DSH 後要重測。
- Workspace order 是 Host-global，跨 tabs 共用；不是每個 sidebar view 可以有獨立的「工作中」排序。
- v1 `running` 的定義基於 Agent lifecycle，不代表所有背景活動：例如只有 scheduled reminder 或背景 job 而 agent 沒有 running 時，不會觸發。若日後要包括，需要再接 `workspace/session-activity` 或相關 provider。
- 若多個 workspace 同時 running，只有一個可以在頂；本方案以「最近開始 running」為準，其他會留在其後。這是需要明確接受的產品規則。
- Plugin 不會爭奪用戶的手動 drag；所以有人在 workspace 自動推頂後手動拖走它，plugin 不會持續強行將它留在頂。若想要「工作期間一直鎖在頂」，需要另外規則（例如 interval 或狀態變化時重推），本計劃不建議 v1 這樣做。

## 8. 實作前要確認的決定

| 問題 | 建議 v1 | 影響 |
|---|---|---|
| 什麼時候推頂？ | 可見 session 的 agent `idle → running` | 若應改為「選中/打開 session」就是 Client 方案，範圍不同 |
| 工作完 / cancel 後？ | 留在頂，不返回原位 | 若要返回原本位置，需要記住舊位置及處理刪除 |
| `subagent` / `side` session 算不算？ | 不算（`includeHiddenSessions: false`） | 子代理活動是否也算 workspace 工作 |
| 安裝 plugin 時已 running 的 session 追不追補？ | 不追補 | 如需即時效果，要決定多個 running 時怎麼排 |

如果以上四個建議都 OK，就可以照此進入實作；如「工作」其實是「一選中就推」，請先講，會另寫一版以 `ctx.uiSession` / main view selection 為觸發點的 Client plugin 計劃。

## 9. 獲確認後的實作步驟（現在不做）

1. 建 Host-only bundle 的 `package.json`、`cordis.patch.yml`、locale、detail、icon。
2. 撰寫 `promote-queue.js` 的 single-flight scheduler 和單元測試。
3. 在 `index.js` 接上 `agent/status`、session→workspace 對應及 `workspaceRegistry`；加入 unload cleanup 和錯誤記錄。
4. 用 DSH bundle 安裝流程安裝到目前 profile，實際在 Web GUI 驗證；若失敗保留原 order 並根據真實 error 修正。
5. 完成後回報實際檔案位置、啟用狀態、已驗證及未驗證項目；未得同意不會改任何 DSH 安裝檔案。

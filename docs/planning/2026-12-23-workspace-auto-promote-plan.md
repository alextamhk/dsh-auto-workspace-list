# DSH plugin：工作中的 Workspace 自動排到 Workspace list 頂部

- 日期：2026-12-23
- 狀態：**已實作（v0.1.0），已安裝到 web profile**
- 修訂：2026-12-23（依審核意見修正「可見」定義、自動 wake 行為及 `workspace/session-activity` 的描述；同日執行 v1 實作）
- 目標環境：DSH Web profile，Windows；已安裝的 DSH 為 `@deepseek-ai/dsh` **0.3.0-rc.4**
- 工作目錄：`C:\Projects\dsh-auto-workspace-list`

## 1. 目標

目前 Workspaces 側欄的順序由用戶手動拖動，順序會持久保存。當轉去另一個 workspace 開工時，要再手動將它拖到最頂。

寫一個本機 DSH plugin：**當一個 workspace 開始工作時，自動將該 workspace 移到 Workspace list 第一位**。不需要手動拖動、不需要重新整理頁面；Host 的 workspace order 是唯一權威，所以已打開的 DSH client 會經現有 workspace 更新流同步。

只改 top-level Workspace 的顯示順序。不改 session 在 workspace 內的順序或 pin、archive 狀態、title、collapsed 狀態、正在選中的 session，也不改 workspace 分組方式。

## 2. 「開始工作」的定義（v1 建議；實作前請確認）

v1 建議以 Host 的 Agent lifecycle 為準則：

> **任何一個屬於該 Workspace、且符合下面 eligible 條件的 Session，其 Agent 由 `idle` 變成 `running` 的一刻，就算是該 Workspace「開始工作」。**

- 對應 Host 事件 `agent/status`，只理 `status === 'running'`（事件只在狀態實際改變時發出）。
- 一個 workspace 可以有多個 session；任何一個新 run 開始都會觸發。
- **eligible session**（明確定義，不用「sidebar 可見」這個 Host 拿不到的 predicate）：`SessionHeader.origin` 是 `subagent` 或 `side` 的 session 不計；`rewind` 與普通 session 照計；`workspaceRegistry.archivedSessionIds` 內的 session 不計。`workspace.sessionIds` 仍包含 archived 的 id，所以要另外查 archived set。新開、未有任何 turn 的 blank session 照計（不要用 Host 的 `sessionListMetadata.blank` 篩，它在 `turn/start` 才轉 false）。
- **所有 idle → running 的原因都觸發**：不只用戶按 send，scheduled reminder、background job 的 wakeup 通知、goal round、subagent settlement、session auto-resume 等自動 wake 都會令 Agent 由 `idle` 轉 `running`，所以照計。
- **不觸發**：只點擊、打開、選中 session 或 workspace；只閱讀或複製；“頁面 reload”本身；不會令 Agent 離開 `idle` 的背景活動（例如 `runMaintenance` 期間 public status 仍為 `idle`）。
- 工作完結（回到 `idle`）、取消或出錯時，**不**會把 workspace 推返原位。自動推頂後它會留在頂，直至另一個 workspace 開始工作，或用戶手動拖動。

> 注意：如果「工作」實際是指「一選中 / 打開該 workspace 或其中一個 session」，就要改由 Client 端觸發，因為選中狀態在 UI，不在 Host；詳見 §8。以下以「Agent running」為主方案。

## 3. 現有 DSH 機制（已查 0.3.0-rc.4 原始碼）

- `ctx.workspaceRegistry` 是 Host 的 workspace 權威來源。`list()` 按持久化的顯示順序返回；`insertBefore(id, beforeId)` 在同一個操作隊列中修改持久化的 order。**沒有 `beforeId` 是 append 到最尾，不是推頂**；所以「推頂」＝ `insertBefore(targetId, 當前第一個 id)`。
  - `@deepseek-ai/dsh-workspace/src/index.ts` 的 `list()` / `insertBefore()`；domain state 的 `workspaceIds` 是 authoritative order。
- 順序改動會經 storage domain 的 `domain/changed` 通知 `@deepseek-ai/dsh-api-workspace-controller` 的 `WorkspaceFeed`；Feed 發出 `{ type: 'order', workspaceIds }`，Client 的 `ClientWorkspaceModel` 收到後更新 sidebar。因此 plugin 只需改 Host order，**不需寫 DOM，也不需加 Client slot**。
  - `dsh-api-workspace-controller/src/feed.ts`、`src/client/model.ts`。
- Host 有 `agent/status` 事件，payload 是 `{ agent, status }`，`status` 為 `'idle' | 'running'`，只在狀態真的改變時發出。`agent.session.id` 是 Session id；`Workspace.sessionIds` 包含該 workspace 的 Session ids（archived 的 id 仍在其內；archived set 是 `workspaceRegistry.archivedSessionIds`）。
  - `dsh-agent/src/runtime-types.ts`。
- Workspace 的 order 已由 workspace registry 持久化，所以 plugin 自己不需要新 storage；重新開啟頁面或重啟 DSH 之後，仍沿用最後寫入的 order。

## 4. 推薦方案：Host-only bundle

不新增 UI、不用 DOM MutationObserver；只做一個 Host plugin。

已實作檔案佈局：

```text
package.json
cordis.patch.yml
index.js                # apply(ctx, config)：訂閱 agent/status，接駁調度器
promote-queue.js        # 可獨立單元測試的 single-flight 推頂隊列
eligibility.js          # eligible Session 規則及 workspace 查找
locale/en.json
locale/zh.json
docs/DETAIL.md
docs/DETAIL.zh.md
docs/preview.svg
icon.svg
README.md
test/index.test.mjs
test/promote-queue.test.mjs
```

- Host-only：不需要 `client.js`，不 import React 或 client primitives。
- `export const inject = ['workspaceRegistry']`（如做 startup reconcile 才需要 `agents`），在 `apply(ctx, config)` 內用 `ctx.on('agent/status', ...)` 訂閱；用 `ctx.effect` / `ctx.on` 的 cleanup 確保 unload 時移除監聽及停止新工作。
- 按 DSH bundle 規範補齊 Plugin Manager display metadata（locale、detail、icon），並用 `engines.dsh: ^0.3.0-rc.4` 標明支援範圍。
- v1 的 `Config` 可以只有 `includeHiddenSessions`（boolean，預設 `false`；是否將 `subagent` / `side` session 也計算在內）。其他行為先固定，避免過多設定；日後有需要再擴充。

### 執行流程

1. 收到 `agent/status`，只理 `status === 'running'`。
2. 按 §2 eligible 條件過濾 session（含用 `workspaceRegistry.archivedSessionIds` 排除 archived）。用 `workspaceRegistry.list()` 找回 `workspace.sessionIds.includes(sessionId)` 的 workspace（一個 session 最多屬一個 workspace）。找不到就忽略。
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
  if (!draining) void drain().catch(reportUnexpected)
}

async function drain() {
  draining = true
  try {
    while (pending !== undefined) {
      const id = pending
      pending = undefined

      try {
        const list = workspaceRegistry.list()
        if (list.length === 0 || list[0].id === id) continue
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

`list()` 要包在 try 內；`drain()` 要 `.catch(...)`，避免未預期 rejection 變成 unhandled rejection。Cleanup 只可以停止新工作；已 in-flight 的 `insertBefore` 仍可能完成一次寫入。

### 併發 / 衝突規則

- **多個 workspace 同時 running**：哪個 session 最新由 `idle` → `running`，該 workspace 最終就在頂。必須用 single-flight + latest-wins；不要讓每個 event 各自 fire-and-forget，否則較晚的 event 可能因較早 event 的 await 而輸了順序。
- **用戶手動拖動**：手動排序應受尊重。Plugin 只在新一次 running transition 才再推；不會用 timer 或背景檢查「現在誰 running」去搶返。若拖動幾乎與 plugin 寫入同時，就由 registry 的 serialized queue 決定先後；plugin 不立刻 retry 去對抗手動排序。手動拖動後，同一工作如果沒有新的 running transition，就保持手動位置。
- **Idle**：沒有動作，留在頂，不返回原位。
- **啟動 / plugin reload**：建議 v1 不追補。已 running 的既有 agent 沒有可靠的「幾時開始」時間，安裝 plugin 時不應無故 reorder；只對之後發生的 idle → running 作出反應。此項可再確認。
- **Workspace 被刪 / 重建**：每次用 fresh list，找不到就 skip；新 id 當作另一個 workspace。
- **Plugin unload / disable**：移除 listener 及 pending，停止新的工作；已 in-flight 的一次 `insertBefore` 仍可能完成，之後不再改 order。已改的 order 保留。重新 enable 不會回滾。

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
- scheduled reminder／background job wakeup 等自動 wake 令 Agent 由 `idle` 轉 `running` → 照樣推頂（v1 定義包括自動 wake）。
- 新開 blank session 第一次 run → 照計；archived session → 即使 `agent/status` 短暫轉 `running`，都因 archived set 而不計。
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
- v1 `running` 的定義基於 Agent lifecycle：任何令 Agent 由 `idle` 轉 `running` 的東西都會觸發，包括 scheduled reminder、background job 的 wakeup 通知、goal round、subagent settlement 等自動 wake——即使用戶沒有按 send。若只想算用戶主動發起，必須另加 message source 的判斷，不是 v1 範圍。`workspace/session-activity` 是 archive 前的 admission waterfall（被動查詢，不是通知 stream），不能用來訂閱活動。
- 若多個 workspace 同時 running，只有一個可以在頂；本方案以「最近開始 running」為準，其他會留在其後。這是需要明確接受的產品規則。
- Plugin 不會爭奪用戶的手動 drag；所以有人在 workspace 自動推頂後手動拖走它，plugin 不會持續強行將它留在頂。若想要「工作期間一直鎖在頂」，需要另外規則（例如 interval 或狀態變化時重推），本計劃不建議 v1 這樣做。

## 8. 實作前要確認的決定

| 問題 | 建議 v1 | 影響 |
|---|---|---|
| 什麼時候推頂？ | eligible session 的 agent `idle → running`（包括 schedule／job 等自動 wake） | 若應改為「選中/打開 session」就是 Client 方案；若只算用戶發起的 run，要另加 message source 判斷，範圍不同 |
| 自動 wake（scheduled reminder、job completion、goal round 等）算不算？ | 算（按 Agent lifecycle 定義） | 若不算，需以 message source 再篩，改變實作 |
| 工作完 / cancel 後？ | 留在頂，不返回原位 | 若要返回原本位置，需要記住舊位置及處理刪除 |
| `subagent` / `side` session 算不算？ | 不算（`includeHiddenSessions: false`） | 子代理活動是否也算 workspace 工作 |
| 安裝 plugin 時已 running 的 session 追不追補？ | 不追補 | 如需即時效果，要決定多個 running 時怎麼排 |

以上五項建議已按用戶指示採用為 v1。如「工作」其實是「一選中就推」，會另寫一版以 `ctx.uiSession` / main view selection 為觸發點的 Client plugin 計劃。

## 9. 獲確認後的實作步驟（已完成）

1. 建 Host-only bundle 的 `package.json`、`cordis.patch.yml`、locale、detail、icon。
2. 撰寫 `promote-queue.js` 的 single-flight scheduler 和單元測試。
3. 在 `index.js` 接上 `agent/status`、session→workspace 對應及 `workspaceRegistry`；加入 unload cleanup 和錯誤記錄。
4. 用 DSH bundle 安裝流程安裝到目前 profile，實際在 Web GUI 驗證；若失敗保留原 order 並根據真實 error 修正。
5. 完成後回報實際檔案位置、啟用狀態、已驗證及未驗證項目；未得同意不會改任何 DSH 安裝檔案。

## 10. 實作結果（2026-12-23）

- Bundle：`dsh-workspace-auto-promote` v0.1.0，位於 repo root；經 `plugin_manager` `install_bundle` 安裝到 web profile。
- 檔案：`index.js`、`promote-queue.js`、`eligibility.js`、`cordis.patch.yml`、`locale/{en,zh}.json`、`docs/`、`icon.svg`、`README.md`、`test/`。
- 單元測試：`node --test test/*.test.mjs` → 14 pass。涵蓋 queue 的 single-flight／latest-wins／error／dispose，以及 origin／archived／includeHiddenSessions 的 eligibility 規則。
- 已核實：bundle `installed: true`、`enabled: true`；plugin row `include:workspace-auto-promote` 的 `fiberPhase: active`；composed profile 有該 row 的 `includeHiddenSessions: false` config。
- 間接 live evidence（storage）：安裝後、18:34 前 top 是 `gemsai.com`；18:34:13 HKT，`mt_data_collect` 內 `session-bd233a81-...` 出現 `turn/start`，同一秒 `workspace.json` 寫入並把該 Workspace 排到 top。與插件 idle → running 推頂吻合，但不能排除用戶手動拖動。
- 尚未直接從 Web GUI 觀察（Chrome CUA 授權逾時，無法操作或截圖）；Plugin Manager metadata／icon 的 rendered 顯示亦未做視覺驗證。
- UI/UX subagent review（靜態）：blocking 無；已按其 major/minor 建議更新 locale description（idle 後留頂、includeHiddenSessions 設定位置、中文用語、移除內部 API 名）並在 README 補上失敗只會 logger.warn 的限制。

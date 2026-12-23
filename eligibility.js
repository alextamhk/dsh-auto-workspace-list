/** Pure Session-eligibility helpers for the v1 Workspace auto-promote rule. */

/**
 * Whether a Session counts for promotion.
 *
 * Rewind and ordinary Sessions count. Subagent and side Sessions count only
 * with includeHiddenSessions. Archived Sessions never count (the archived id
 * remains in Workspace.sessionIds). Blank/new Sessions are not filtered here:
 * they count on their first turn.
 *
 * @param {{ header: { origin?: string }, sessionId: string, archivedSessionIds: readonly string[], includeHiddenSessions?: boolean }} input
 * @returns {boolean}
 */
export function isEligibleSession({ header, sessionId, archivedSessionIds, includeHiddenSessions = false }) {
  if (!includeHiddenSessions && (header.origin === 'subagent' || header.origin === 'side')) return false
  return !archivedSessionIds.includes(sessionId)
}

/**
 * @param {readonly { id: string, sessionIds: readonly string[] }[]} workspaces
 * @param {string} sessionId
 * @returns {{ id: string, sessionIds: readonly string[] } | undefined}
 */
export function findOwningWorkspace(workspaces, sessionId) {
  return workspaces.find(workspace => workspace.sessionIds.includes(sessionId))
}


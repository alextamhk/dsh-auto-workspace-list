/** Host-only plugin: when an eligible Session's Agent enters running, promote its Workspace. */

import { findOwningWorkspace, isEligibleSession } from './eligibility.js'
import { createPromoteQueue } from './promote-queue.js'

/** Cordis plugin name. */
export const name = 'workspace-auto-promote'

/** Required Host service. */
export const inject = ['workspaceRegistry']

/** Standard Schema for this plugin's single optional config field. */
export const Config = {
  '~standard': {
    version: 1,
    vendor: 'workspace-auto-promote',
    validate(value) {
      const candidate = value ?? {}
      if (typeof candidate !== 'object' || Array.isArray(candidate)) {
        return { issues: [{ message: 'config must be an object' }] }
      }
      const includeHiddenSessions = candidate.includeHiddenSessions
      if (includeHiddenSessions !== undefined && typeof includeHiddenSessions !== 'boolean') {
        return { issues: [{ message: 'includeHiddenSessions must be a boolean', path: ['includeHiddenSessions'] }] }
      }
      return { value: { ...candidate, includeHiddenSessions: includeHiddenSessions ?? false } }
    },
  },
}

function errorText(error) {
  return error instanceof Error ? (error.stack ?? error.message) : String(error)
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ includeHiddenSessions: boolean }} config
 */
export function apply(ctx, config) {
  const includeHiddenSessions = config?.includeHiddenSessions === true
  const registry = ctx.workspaceRegistry

  const queue = createPromoteQueue(registry, {
    onError(error) {
      ctx.logger.warn('workspace-auto-promote: reorder failed: ' + errorText(error))
    },
  })

  const removeListener = ctx.on('agent/status', ({ agent, status }) => {
    if (status !== 'running') return
    try {
      const session = agent.session
      if (!isEligibleSession({
        header: session.header,
        sessionId: session.id,
        archivedSessionIds: registry.archivedSessionIds,
        includeHiddenSessions,
      })) return

      const workspace = findOwningWorkspace(registry.list(), session.id)
      if (workspace === undefined) return
      queue.submit(workspace.id)
    } catch (error) {
      ctx.logger.warn('workspace-auto-promote: agent/status handling failed: ' + errorText(error))
    }
  })

  ctx.effect(() => () => {
    removeListener()
    queue.dispose()
  }, 'workspace-auto-promote')
}


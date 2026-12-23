/**
 * Single-flight, latest-wins queue for promoting one Workspace to the top.
 *
 * Only one insertBefore() is in flight at a time. A submit() made while the
 * worker is draining replaces the pending target, so the most recent intent wins.
 */

/**
 * @typedef {object} PromoteRegistry
 * @property {() => readonly { id: string }[]} list - Current Workspace order (synchronous).
 * @property {(id: string, beforeId: string) => Promise<unknown>} insertBefore - Move a Workspace.
 */

/**
 * @param {PromoteRegistry} registry - Workspace registry seam (real or fake).
 * @param {{ onError?: (error: unknown) => void }} [options] - Failure reporter; each intent is reported once.
 * @returns {{ submit: (workspaceId: string) => void, dispose: () => void }}
 */
export function createPromoteQueue(registry, options = {}) {
  const onError = options.onError ?? (() => {})
  let pending
  let hasPending = false
  let draining = false
  let disposed = false

  function report(error) {
    try {
      onError(error)
    } catch {
      // A logger failure must not become an unhandled rejection.
    }
  }

  function submit(workspaceId) {
    if (disposed) return
    pending = workspaceId
    hasPending = true
    if (draining) return
    draining = true
    void drain().catch(report)
  }

  async function drain() {
    try {
      while (hasPending && !disposed) {
        const target = pending
        pending = undefined
        hasPending = false

        try {
          const order = registry.list()
          if (order.length === 0 || order[0].id === target) continue
          await registry.insertBefore(target, order[0].id)
        } catch (error) {
          report(error)
        }
      }
    } finally {
      draining = false
    }
  }

  function dispose() {
    disposed = true
    pending = undefined
    hasPending = false
  }

  return { submit, dispose }
}


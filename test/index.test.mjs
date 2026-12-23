import test from 'node:test'
import assert from 'node:assert/strict'
import { Config, apply, inject, name } from '../index.js'

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

function createHarness({ includeHiddenSessions = false } = {}) {
  const workspaces = [
    { id: 'A', sessionIds: ['a1'] },
    { id: 'B', sessionIds: ['b1'] },
    { id: 'C', sessionIds: ['c1'] },
  ]
  let order = workspaces.map(workspace => workspace.id)
  const byId = new Map(workspaces.map(workspace => [workspace.id, workspace]))
  const listeners = new Set()
  const cleanups = []
  const requests = []
  const warnings = []
  const registry = {
    archivedSessionIds: [],
    list() { return order.map(id => ({ id, sessionIds: byId.get(id).sessionIds })) },
    async insertBefore(id, beforeId) {
      requests.push([id, beforeId])
      order = order.filter(candidate => candidate !== id)
      const at = order.indexOf(beforeId)
      order.splice(at === -1 ? order.length : at, 0, id)
      return [...order]
    },
  }
  const ctx = {
    workspaceRegistry: registry,
    logger: { warn: message => warnings.push(String(message)) },
    on(_name, listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    effect(factory) {
      cleanups.push(factory())
    },
  }
  apply(ctx, { includeHiddenSessions })
  return {
    get order() { return [...order] },
    requests,
    warnings,
    registry,
    emitStatus(sessionId, status = 'running', origin) {
      const header = origin === undefined ? {} : { origin }
      for (const listener of [...listeners]) {
        listener({ status, agent: { session: { id: sessionId, header } } })
      }
    },
    dispose() { for (const cleanup of cleanups.splice(0)) cleanup?.() },
  }
}

test('running promotes the Workspace that owns the Session; idle does not reorder', async () => {
  const harness = createHarness()
  harness.emitStatus('b1', 'running')
  await flush()
  assert.deepEqual(harness.order, ['B', 'A', 'C'])
  assert.deepEqual(harness.requests, [['B', 'A']])

  harness.emitStatus('b1', 'idle')
  await flush()
  assert.deepEqual(harness.order, ['B', 'A', 'C'])
  assert.equal(harness.requests.length, 1)

  harness.emitStatus('b1', 'running')
  await flush()
  assert.equal(harness.requests.length, 1, 'already first is a no-op')
})

test('subagent and side origins are ignored unless includeHiddenSessions is true', async () => {
  const harness = createHarness()
  harness.emitStatus('b1', 'running', 'subagent')
  harness.emitStatus('b1', 'running', 'side')
  await flush()
  assert.deepEqual(harness.requests, [])

  harness.emitStatus('b1', 'running', 'rewind')
  await flush()
  assert.deepEqual(harness.order, ['B', 'A', 'C'])

  const hidden = createHarness({ includeHiddenSessions: true })
  hidden.emitStatus('b1', 'running', 'subagent')
  await flush()
  assert.deepEqual(hidden.order, ['B', 'A', 'C'])
})

test('archived Sessions never count, even with includeHiddenSessions', async () => {
  const harness = createHarness({ includeHiddenSessions: true })
  harness.registry.archivedSessionIds = ['b1']
  harness.emitStatus('b1', 'running')
  await flush()
  assert.deepEqual(harness.requests, [])
})

test('unknown Sessions are ignored and cleanup removes the listener', async () => {
  const harness = createHarness()
  harness.emitStatus('missing', 'running')
  await flush()
  assert.deepEqual(harness.requests, [])

  harness.dispose()
  harness.emitStatus('b1', 'running')
  await flush()
  assert.deepEqual(harness.requests, [])
})

test('manifest exports and Config follow the DSH plugin contract', () => {
  assert.equal(name, 'workspace-auto-promote')
  assert.deepEqual(inject, ['workspaceRegistry'])
  assert.deepEqual(Config['~standard'].validate(undefined), { value: { includeHiddenSessions: false } })
  assert.deepEqual(Config['~standard'].validate({ includeHiddenSessions: true }), { value: { includeHiddenSessions: true } })
  assert.ok(Config['~standard'].validate({ includeHiddenSessions: 'yes' }).issues.length > 0)
})


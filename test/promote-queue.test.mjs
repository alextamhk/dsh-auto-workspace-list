import test from 'node:test'
import assert from 'node:assert/strict'
import { createPromoteQueue } from '../promote-queue.js'
import { findOwningWorkspace, isEligibleSession } from '../eligibility.js'

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

function createFakeRegistry(initial = ['A', 'B', 'C']) {
  let order = [...initial]
  const calls = []
  const waits = []
  return {
    get order() { return [...order] },
    calls,
    get waiting() { return waits.length },
    list() { return order.map(id => ({ id, sessionIds: [] })) },
    insertBefore(id, beforeId) {
      calls.push([id, beforeId])
      return new Promise((resolve, reject) => waits.push({ id, beforeId, resolve, reject }))
    },
    async settle() {
      const wait = waits.shift()
      if (wait === undefined) throw new Error('no pending insertBefore')
      order = order.filter(id => id !== wait.id)
      const at = order.indexOf(wait.beforeId)
      order.splice(at === -1 ? order.length : at, 0, wait.id)
      wait.resolve([...order])
      await flush()
    },
    async reject(error) {
      const wait = waits.shift()
      if (wait === undefined) throw new Error('no pending insertBefore')
      wait.reject(error)
      await flush()
    },
  }
}

test('moves a second-place Workspace before the current first', async () => {
  const registry = createFakeRegistry(['A', 'B', 'C'])
  const errors = []
  const queue = createPromoteQueue(registry, { onError: error => errors.push(error) })

  queue.submit('B')
  assert.deepEqual(registry.calls, [['B', 'A']])
  await registry.settle()

  assert.deepEqual(registry.order, ['B', 'A', 'C'])
  assert.deepEqual(registry.calls, [['B', 'A']])
  assert.equal(errors.length, 0)
})

test('does not write when the target is already first', async () => {
  const registry = createFakeRegistry(['A', 'B', 'C'])
  const queue = createPromoteQueue(registry)

  queue.submit('A')
  await flush()

  assert.deepEqual(registry.calls, [])
  assert.deepEqual(registry.order, ['A', 'B', 'C'])
  assert.equal(registry.waiting, 0)
})

test('latest intent wins while a drain is in flight', async () => {
  const registry = createFakeRegistry(['A', 'B', 'C'])
  const queue = createPromoteQueue(registry)

  queue.submit('B')
  assert.deepEqual(registry.calls, [['B', 'A']])
  queue.submit('C')
  assert.equal(registry.calls.length, 1, 'C is pending, not written in parallel')

  await registry.settle()
  assert.deepEqual(registry.order, ['B', 'A', 'C'])
  assert.deepEqual(registry.calls, [['B', 'A'], ['C', 'B']])

  await registry.settle()
  assert.deepEqual(registry.order, ['C', 'B', 'A'])
  assert.equal(registry.waiting, 0)
})

test('intermediate intents are superseded by the latest submit', async () => {
  const registry = createFakeRegistry(['A', 'B', 'C', 'D'])
  const queue = createPromoteQueue(registry)

  queue.submit('B')
  queue.submit('C')
  queue.submit('D')
  await registry.settle()

  assert.deepEqual(registry.calls, [['B', 'A'], ['D', 'B']])
  await registry.settle()
  assert.deepEqual(registry.order, ['D', 'B', 'A', 'C'])
})

test('a failed intent is reported once and the next pending intent still runs', async () => {
  const registry = createFakeRegistry(['A', 'B', 'C'])
  const errors = []
  const queue = createPromoteQueue(registry, { onError: error => errors.push(error) })

  queue.submit('missing')
  queue.submit('B')
  await registry.reject(new Error('WorkspaceOrderInvalidError'))

  assert.equal(errors.length, 1)
  assert.match(String(errors[0]), /WorkspaceOrderInvalidError/)
  assert.deepEqual(registry.calls, [['missing', 'A'], ['B', 'A']])
  await registry.settle()
  assert.deepEqual(registry.order, ['B', 'A', 'C'])
  assert.equal(errors.length, 1)
})

test('recovers after list() throws unexpectedly', async () => {
  let order = ['A', 'B']
  let shouldThrow = true
  const calls = []
  const errors = []
  const registry = {
    list() {
      if (shouldThrow) {
        shouldThrow = false
        throw new Error('list failed')
      }
      return order.map(id => ({ id, sessionIds: [] }))
    },
    async insertBefore(id, beforeId) {
      calls.push([id, beforeId])
      order = [id, ...order.filter(candidate => candidate !== id)]
    },
  }
  const queue = createPromoteQueue(registry, { onError: error => errors.push(error) })

  queue.submit('B')
  await flush()
  assert.equal(errors.length, 1)
  assert.deepEqual(calls, [])

  queue.submit('B')
  await flush()
  assert.deepEqual(order, ['B', 'A'])
  assert.deepEqual(calls, [['B', 'A']])
})

test('dispose drops pending work and ignores later submits', async () => {
  const registry = createFakeRegistry(['A', 'B', 'C'])
  const queue = createPromoteQueue(registry)

  queue.submit('B')
  queue.submit('C')
  queue.dispose()
  await registry.settle()
  await flush()

  assert.deepEqual(registry.order, ['B', 'A', 'C'])
  assert.deepEqual(registry.calls, [['B', 'A']])
  assert.equal(registry.waiting, 0)

  queue.submit('A')
  await flush()
  assert.equal(registry.calls.length, 1)
})

test('isEligibleSession applies origin and archived rules', () => {
  const base = { sessionId: 's1', archivedSessionIds: [], includeHiddenSessions: false }
  assert.equal(isEligibleSession({ ...base, header: {} }), true)
  assert.equal(isEligibleSession({ ...base, header: { origin: 'rewind' } }), true)
  assert.equal(isEligibleSession({ ...base, header: { origin: 'subagent' } }), false)
  assert.equal(isEligibleSession({ ...base, header: { origin: 'side' } }), false)
  assert.equal(isEligibleSession({ ...base, header: { origin: 'subagent' }, includeHiddenSessions: true }), true)
  assert.equal(isEligibleSession({ ...base, header: { origin: 'side' }, includeHiddenSessions: true }), true)
  assert.equal(isEligibleSession({ ...base, header: {}, archivedSessionIds: ['s1'] }), false)
  assert.equal(isEligibleSession({ ...base, header: {}, archivedSessionIds: ['s1'], includeHiddenSessions: true }), false)
})

test('findOwningWorkspace finds the account containing the Session', () => {
  const workspaces = [
    { id: 'W1', sessionIds: ['s1'] },
    { id: 'W2', sessionIds: ['s2', 's3'] },
  ]
  assert.equal(findOwningWorkspace(workspaces, 's3').id, 'W2')
  assert.equal(findOwningWorkspace(workspaces, 'missing'), undefined)
})


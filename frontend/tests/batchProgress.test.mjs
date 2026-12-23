import test from 'node:test'
import assert from 'node:assert/strict'
import {
  shouldAutoExpandGroup,
  collectFailedItems,
  markTaskQueuedInBatches,
} from '../src/utils/batchProgress.js'

test('shouldAutoExpandGroup expands when any item is running or failed', () => {
  assert.equal(shouldAutoExpandGroup([{ status: 'running' }]), true)
  assert.equal(shouldAutoExpandGroup([{ status: 'success' }, { status: 'failed' }]), true)
  assert.equal(shouldAutoExpandGroup([{ status: 'success' }, { status: 'queued' }]), false)
  assert.equal(shouldAutoExpandGroup([]), false)
  assert.equal(shouldAutoExpandGroup(null), false)
})

test('collectFailedItems gathers only failed items with batchId in order', () => {
  const batches = [
    {
      id: 'b1',
      items: [
        { id: 't1', status: 'success' },
        { id: 't2', status: 'failed', platform: '抖音' },
      ],
    },
    {
      id: 'b2',
      items: [
        { id: 't3', status: 'cancelled' },
        { id: 't4', status: 'failed', platform: '快手' },
      ],
    },
  ]
  const failed = collectFailedItems(batches)
  assert.deepEqual(
    failed.map(entry => [entry.batchId, entry.item.id]),
    [['b1', 't2'], ['b2', 't4']]
  )
  assert.deepEqual(collectFailedItems(null), [])
})

test('markTaskQueuedInBatches resets status, error_message, and publish_url', () => {
  const batches = [
    {
      id: 'b1',
      items: [
        { id: 't1', status: 'failed', error_message: 'boom', publish_url: 'https://example.com' },
        { id: 't2', status: 'success', error_message: '', publish_url: 'https://ok.com' },
      ],
    },
  ]
  assert.equal(markTaskQueuedInBatches(batches, 't1'), true)
  assert.deepEqual(batches[0].items[0], {
    id: 't1',
    status: 'queued',
    error_message: '',
    publish_url: '',
  })
  assert.equal(batches[0].items[1].status, 'success')
  assert.equal(markTaskQueuedInBatches(batches, 'missing'), false)
  assert.equal(markTaskQueuedInBatches(null, 't1'), false)
})

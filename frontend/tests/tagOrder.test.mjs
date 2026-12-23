import test from 'node:test'
import assert from 'node:assert/strict'
import { reorderTags, computeDropTargetIndex } from '../src/utils/tagOrder.js'

test('reorderTags moves a tag backward without mutating input', () => {
  const input = ['抽卡', 'AI', '卡牌', '开包']
  const result = reorderTags(input, 3, 0)
  assert.deepEqual(result, ['开包', '抽卡', 'AI', '卡牌'])
  assert.deepEqual(input, ['抽卡', 'AI', '卡牌', '开包'])
})

test('reorderTags moves a tag forward without mutating input', () => {
  const input = ['抽卡', 'AI', '卡牌', '开包']
  const result = reorderTags(input, 0, 2)
  assert.deepEqual(result, ['AI', '卡牌', '抽卡', '开包'])
  assert.deepEqual(input, ['抽卡', 'AI', '卡牌', '开包'])
})

test('reorderTags handles adjacent swaps', () => {
  assert.deepEqual(reorderTags(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c'])
  assert.deepEqual(reorderTags(['a', 'b', 'c'], 2, 1), ['a', 'c', 'b'])
})

test('reorderTags returns shallow copy on no-op or invalid indices', () => {
  const input = ['a', 'b', 'c']
  const same = reorderTags(input, 1, 1)
  assert.deepEqual(same, input)
  assert.notEqual(same, input)

  assert.deepEqual(reorderTags(input, -1, 1), input)
  assert.deepEqual(reorderTags(input, 0, 3), input)
  assert.deepEqual(reorderTags(input, 1.5, 0), input)
  assert.deepEqual(reorderTags(input, 0, NaN), input)
  assert.deepEqual(reorderTags(null, 0, 1), [])
})

test('computeDropTargetIndex resolves backward drops', () => {
  // Dragging index 3 ('d') before index 0 ('a') -> 0
  assert.equal(computeDropTargetIndex(3, 0, 'before', 4), 0)
  // Dragging index 3 ('d') after index 0 ('a') -> 1
  assert.equal(computeDropTargetIndex(3, 0, 'after', 4), 1)
  // Dragging index 2 ('c') before index 1 ('b') -> 1
  assert.equal(computeDropTargetIndex(2, 1, 'before', 4), 1)
})

test('computeDropTargetIndex resolves forward drops and drop to end', () => {
  // Dragging index 0 ('a') before index 2 ('c') -> 1
  assert.equal(computeDropTargetIndex(0, 2, 'before', 4), 1)
  // Dragging index 0 ('a') after index 2 ('c') -> 2
  assert.equal(computeDropTargetIndex(0, 2, 'after', 4), 2)
  // Dragging index 0 ('a') after last index 3 ('d') -> 3
  assert.equal(computeDropTargetIndex(0, 3, 'after', 4), 3)
})

test('computeDropTargetIndex treats self and equivalent adjacent positions as no-op', () => {
  // Dropping on itself
  assert.equal(computeDropTargetIndex(1, 1, 'before', 4), 1)
  assert.equal(computeDropTargetIndex(1, 1, 'after', 4), 1)
  // Dropping right after previous item
  assert.equal(computeDropTargetIndex(2, 1, 'after', 4), 2)
  // Dropping right before next item
  assert.equal(computeDropTargetIndex(1, 2, 'before', 4), 1)
})

test('computeDropTargetIndex guards invalid indices and single-item lists', () => {
  assert.equal(computeDropTargetIndex(0, 0, 'after', 1), 0)
  assert.equal(computeDropTargetIndex(0, 5, 'after', 4), 0)
  assert.equal(computeDropTargetIndex(-1, 1, 'before', 4), -1)
  assert.equal(computeDropTargetIndex(1, 1.2, 'before', 4), 1)
})

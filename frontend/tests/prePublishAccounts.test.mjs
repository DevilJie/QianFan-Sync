import test from 'node:test'
import assert from 'node:assert/strict'
import { selectAccountsForPrePublishCheck } from '../src/utils/prePublishAccounts.js'

test('selectAccountsForPrePublishCheck returns all deduplicated accounts in pre-publish mode', () => {
  const accounts = [
    { id: 1, name: '抖音', status: '正常' },
    { id: 2, name: 'YouTube', status: '异常' },
    { id: 1, name: '抖音', status: '正常' },
    { id: 3, name: 'TikTok', status: '验证中' },
  ]
  const result = selectAccountsForPrePublishCheck(accounts, 'pre-publish')
  assert.deepEqual(result.map(a => a.id), [1, 2, 3])
})

test('selectAccountsForPrePublishCheck returns only non-normal accounts in startup mode', () => {
  const accounts = [
    { id: 1, name: '抖音', status: '正常' },
    { id: 2, name: 'YouTube', status: '异常' },
    { id: 3, name: 'TikTok', status: '验证中' },
    { id: 2, name: 'YouTube', status: '异常' },
  ]
  const result = selectAccountsForPrePublishCheck(accounts, 'startup')
  assert.deepEqual(result.map(a => a.id), [2, 3])
  assert.deepEqual(
    selectAccountsForPrePublishCheck([{ id: 1, name: '抖音', status: '正常' }], 'startup'),
    []
  )
})

test('selectAccountsForPrePublishCheck handles empty and null inputs', () => {
  assert.deepEqual(selectAccountsForPrePublishCheck([], 'pre-publish'), [])
  assert.deepEqual(selectAccountsForPrePublishCheck(null, 'startup'), [])
  assert.deepEqual(selectAccountsForPrePublishCheck([null, undefined], 'pre-publish'), [])
})

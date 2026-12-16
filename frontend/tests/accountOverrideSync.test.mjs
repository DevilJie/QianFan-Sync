import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mergeAccountFormSettings,
  computeNextAccountOverride,
  resolveActiveSelectionAfterAccountChange,
} from '../src/utils/accountOverrideSync.js'

const MEDIA_KEYS = new Set([
  'videoLandscape',
  'videoPortrait',
  'coverLandscape',
  'coverPortrait',
  'coverLandscape169',
  'coverPortrait916',
])

test('clearing description when platform.description > 300 chars preserves empty override', () => {
  const longDesc = 'a'.repeat(350)
  const platform = { title: 'Title', description: longDesc, tags: ['t1'] }
  const formVal = { title: 'Title', description: '', tags: ['t1'] }

  const next = computeNextAccountOverride(formVal, platform, {}, MEDIA_KEYS)
  assert.deepEqual(next, { description: '' })

  const merged = mergeAccountFormSettings(platform, next, MEDIA_KEYS)
  assert.equal(merged.description, '')
})

test('clearing description when platform.description is empty removes stale override and keeps media keys', () => {
  const platform = { title: 'Title', description: '', tags: [] }
  const existing = {
    description: 'b'.repeat(400),
    videoLandscape: { id: 101, stored_path: 'materials/v.mp4' },
    coverLandscape169: { id: 202, stored_path: 'materials/c.jpg' },
  }
  const formVal = { title: 'Title', description: '', tags: [] }

  const next = computeNextAccountOverride(formVal, platform, existing, MEDIA_KEYS)
  assert.deepEqual(next, {
    videoLandscape: { id: 101, stored_path: 'materials/v.mp4' },
    coverLandscape169: { id: 202, stored_path: 'materials/c.jpg' },
  })
  assert.equal('description' in next, false)

  const merged = mergeAccountFormSettings(platform, next, MEDIA_KEYS)
  assert.equal(merged.description, '')
  assert.equal('videoLandscape' in merged, false)
})

test('explicit false override (isOriginal=false) is preserved when platform default is true', () => {
  const platform = { title: 'Title', isOriginal: true, description: '' }
  const formVal = { title: 'Title', isOriginal: false, description: '' }

  const next = computeNextAccountOverride(formVal, platform, {}, MEDIA_KEYS)
  assert.deepEqual(next, { isOriginal: false })

  const merged = mergeAccountFormSettings(platform, next, MEDIA_KEYS)
  assert.equal(merged.isOriginal, false)
})

test('explicit empty tags array [] override is preserved and cloned cleanly', () => {
  const platform = { title: 'Title', tags: ['a', 'b'] }
  const formVal = { title: 'Title', tags: [] }

  const next = computeNextAccountOverride(formVal, platform, {}, MEDIA_KEYS)
  assert.deepEqual(next, { tags: [] })

  const merged = mergeAccountFormSettings(platform, next, MEDIA_KEYS)
  assert.deepEqual(merged.tags, [])
  assert.notEqual(merged.tags, next.tags)
})

test('resolveActiveSelectionAfterAccountChange switches form when selected account/platform is unchecked', () => {
  const accountGroups = [
    { key: 'douyin', accounts: [{ id: 10, name: '抖音测试账号' }] },
    { key: 'weixin_gzh', accounts: [{ id: 20, name: '公众号测试账号' }] },
  ]

  // Unchecking douyin (10) and selecting weixin_gzh (20) must switch active selection
  const switched = resolveActiveSelectionAfterAccountChange({
    selectedPlatform: 'douyin',
    selectedAccountId: 10,
    nextIds: [20],
    addedPlatformKeys: ['weixin_gzh'],
    accountGroups,
  })
  assert.deepEqual(switched, {
    selectedPlatform: 'weixin_gzh',
    selectedAccountId: 20,
    changed: true,
  })

  // Keeping selected account (10) while adding weixin_gzh (20) keeps active selection unchanged
  const kept = resolveActiveSelectionAfterAccountChange({
    selectedPlatform: 'douyin',
    selectedAccountId: 10,
    nextIds: [10, 20],
    addedPlatformKeys: ['weixin_gzh'],
    accountGroups,
  })
  assert.deepEqual(kept, {
    selectedPlatform: 'douyin',
    selectedAccountId: 10,
    changed: false,
  })

  // Unchecking all accounts clears selection
  const cleared = resolveActiveSelectionAfterAccountChange({
    selectedPlatform: 'douyin',
    selectedAccountId: 10,
    nextIds: [],
    addedPlatformKeys: [],
    accountGroups,
  })
  assert.deepEqual(cleared, {
    selectedPlatform: null,
    selectedAccountId: null,
    changed: true,
  })
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  limitTags,
  historyVideoSnapshot,
  sanitizeOverrideMedia,
  stripPlatformMediaFields,
  extractOneClickPayload,
  applyOneClickTemplate,
} from '../src/utils/publishPreferences.js'

test('ordered truncation and reserved topic slots without mutation', () => {
  const tags = Array.from({length: 12}, (_, i) => `tag${i}`)
  for (const [platform, count] of [['douyin', 5], ['kuaishou', 4], ['youtube', 10], ['bilibili', 10]]) {
    assert.deepEqual(limitTags(platform, {tags}), tags.slice(0, count))
  }
  assert.equal(limitTags('douyin', {tags, activityId: ['a']}, 2).length, 2)
  assert.equal(limitTags('xiaohongshu', {tags}, 3).length, 7)
  assert.equal(tags.length, 12)
})

test('history restores only failed account, clears timer, preserves false and content', () => {
  const batch = {type: 'video', items: [
    {id: 'ok', status: 'success', account_id: 1, account_configs: {
      title: 'OK', videoLandscape: {id: 'v1', stored_path: 'v1.mp4'},
    }},
    {id: 'bad', status: 'failed', account_id: 7, account_configs: {
      title: 'Video', description: 'Body', tags: ['first'], alteredContent: false,
      videoLandscape: {id: 'v', stored_path: 'v.mp4'}, scheduleTime: '2020-01-01',
    }},
    {id: 'wait', status: 'pending', account_id: 7, account_configs: {
      title: 'Pending', videoLandscape: {id: 'v', stored_path: 'v.mp4'},
    }},
  ]}
  const args = [[{id: 7, platform: 'YouTube'}, {id: 1, platform: 'B站'}], {youtube: {alteredContent: true}, bilibili: {}}, {YouTube: 'youtube', 'B站': 'bilibili'}]
  const restored = historyVideoSnapshot(batch, 'bad', ...args)
  assert.deepEqual(restored.publishAccountIds, [7])
  assert.equal(restored.platformConfigs.youtube.alteredContent, false)
  assert.equal(restored.platformConfigs.youtube.scheduleTime, '')
  assert.equal(restored.platformConfigs.youtube.title, 'Video')
  assert.equal(batch.items[1].account_configs.scheduleTime, '2020-01-01')
  assert.throws(() => historyVideoSnapshot(batch, 'wait', ...args))
  assert.throws(() => historyVideoSnapshot(batch, 'bad', [], args[1], args[2]))
})

test('historyVideoSnapshot avoids stale unchecked media overrides and marks differing media checked', () => {
  const sameVideo = { id: 'vid-new', stored_path: 'new.mp4' }
  const sameCover = { id: 'cov-new', stored_path: 'new.jpg' }
  const diffVideo = { id: 'vid-alt', stored_path: 'alt.mp4' }
  const batch = {
    type: 'video',
    items: [
      {
        id: 'i1',
        status: 'failed',
        account_id: 10,
        account_configs: {
          title: 'Title A',
          videoLandscape: sameVideo,
          coverLandscape: sameCover,
          thumbnail_path: 'covers/old.jpg',
          platform_type: 17,
        },
      },
      {
        id: 'i2',
        status: 'failed',
        account_id: 6,
        account_configs: {
          title: 'Title B',
          videoLandscape: diffVideo,
          coverLandscape: sameCover,
        },
      },
    ],
  }
  const accounts = [
    { id: 10, platform: '微信公众号' },
    { id: 6, platform: 'B站' },
  ]
  const defaults = { weixin_gzh: {}, bilibili: {} }
  const platformKeys = { '微信公众号': 'weixin_gzh', 'B站': 'bilibili' }

  const snap = historyVideoSnapshot(batch, 'i1', accounts, defaults, platformKeys)
  assert.equal(snap.commonConfig.videoLandscape.id, 'vid-new')
  assert.equal(snap.accountOverrides[10].title, 'Title A')
  assert.equal(snap.accountOverrides[10].videoLandscape, undefined)
  assert.equal(snap.accountOverrides[10].coverLandscape, undefined)
  assert.equal(snap.accountOverrides[10].thumbnail_path, undefined)
  assert.equal(snap.accountChecked[10], undefined)

  assert.equal(snap.accountOverrides[6].videoLandscape.id, 'vid-alt')
  assert.equal(snap.accountOverrides[6].coverLandscape, undefined)
  assert.equal(snap.accountChecked[6], true)
  assert.equal(snap.platformConfigs.weixin_gzh.videoLandscape, undefined)
})

test('sanitizeOverrideMedia strips unchecked media and internal keys while preserving checked or text', () => {
  const accountOverrides = {
    '10': {
      title: 'T10',
      description: 'Desc',
      tags: ['a'],
      videoLandscape: { id: 'old-v' },
      coverLandscape: { id: 'old-c' },
      thumbnail_path: 'old.jpg',
      platform_type: 17,
      batchSettings: { title: 'x' },
    },
    '6': {
      title: 'T6',
      videoLandscape: { id: 'custom-v' },
      thumbnail_path: 'custom.jpg',
    },
  }
  const platformOverrides = {
    bilibili: { coverPortrait: { id: 'old-p' }, zone: '科技' },
    douyin: { videoLandscape: { id: 'dy-v' }, title: 'DY' },
  }
  const platformConfigs = {
    bilibili: { title: 'B', videoLandscape: { id: 'stale' }, thumbnail_path: 'x.jpg' },
  }

  sanitizeOverrideMedia(accountOverrides, platformOverrides, { '6': true }, { douyin: true })
  stripPlatformMediaFields(platformConfigs)

  assert.deepEqual(accountOverrides['10'], { title: 'T10', description: 'Desc', tags: ['a'] })
  assert.deepEqual(accountOverrides['6'], { title: 'T6', videoLandscape: { id: 'custom-v' } })
  assert.deepEqual(platformOverrides.bilibili, { zone: '科技' })
  assert.deepEqual(platformOverrides.douyin, { videoLandscape: { id: 'dy-v' }, title: 'DY' })
  assert.deepEqual(platformConfigs.bilibili, { title: 'B' })

  sanitizeOverrideMedia(accountOverrides, platformOverrides, { '6': true }, { douyin: true }, { clearAll: true })
  assert.deepEqual(accountOverrides['6'], { title: 'T6' })
  assert.deepEqual(platformOverrides.douyin, { title: 'DY' })
})

test('one-click fill populates all newly selected platforms and accounts after single-account retry', () => {
  const accounts = [
    { id: 10, platform: '微信公众号' },
    { id: 6, platform: 'B站' },
    { id: 4, platform: '抖音' },
    { id: 11, platform: '快手' },
  ]
  const defaults = {
    weixin_gzh: { title: '', description: '', tags: [], scheduleTime: '', gzhClaimSource: '无需声明' },
    bilibili: { title: '', description: '', tags: [], scheduleTime: '', zone: '', creationDeclaration: '内容无需标注' },
    douyin: { title: '', description: '', tags: [], scheduleTime: '', aiContent: '无需添加自主声明' },
    kuaishou: { title: '', description: '', tags: [], scheduleTime: '', aiContent: '内容无需添加声明' },
  }
  const platformKeys = { '微信公众号': 'weixin_gzh', 'B站': 'bilibili', '抖音': 'douyin', '快手': 'kuaishou' }
  const keyToName = { weixin_gzh: '微信公众号', bilibili: 'B站', douyin: '抖音', kuaishou: '快手' }

  const batch = {
    type: 'video',
    items: [{
      id: 'item-10',
      status: 'cancelled',
      account_id: 10,
      account_configs: {
        title: '旧标题',
        description: '旧描述',
        tags: ['old'],
        videoLandscape: { id: 'vid-1', stored_path: 'v.mp4' },
        coverLandscape: { id: 'cov-1', stored_path: 'c.jpg' },
      },
    }],
  }
  const snap = historyVideoSnapshot(batch, 'item-10', accounts, defaults, platformKeys)
  const selectedKeys = ['weixin_gzh', 'bilibili', 'douyin', 'kuaishou']
  const record = {
    title: '测试视频标题',
    description: '模板描述',
    account_configs: {
      title: '测试视频标题',
      description: '模板描述',
      tags: ['t1', 't2', 't3', 't4', 't5'],
      batchSettings: {
        title: '测试视频标题',
        description: '模板描述',
        tags: ['t1', 't2', 't3', 't4', 't5', 't6', 't7'],
        scheduleTime: '',
      },
    },
    platform_configs: {
      'B站': { zone: '科技·计算机技术', creationDeclaration: '原创' },
      '抖音': { aiContent: '内容由AI生成' },
    },
  }

  const payload = applyOneClickTemplate({
    record,
    targetPlatformKeys: selectedKeys,
    platformConfigs: snap.platformConfigs,
    accountOverrides: snap.accountOverrides,
    defaultPlatformConfigs: defaults,
    accounts,
    getPlatformName: (pk) => keyToName[pk],
  })

  assert.equal(payload.title, '测试视频标题')
  assert.equal(payload.tags.length, 7)
  for (const pk of selectedKeys) {
    assert.equal(snap.platformConfigs[pk].title, '测试视频标题')
    assert.equal(snap.platformConfigs[pk].description, '模板描述')
    assert.deepEqual(snap.platformConfigs[pk].tags, ['t1', 't2', 't3', 't4', 't5', 't6', 't7'])
  }
  assert.equal(snap.platformConfigs.bilibili.zone, '科技·计算机技术')
  assert.equal(snap.platformConfigs.bilibili.creationDeclaration, '原创')
  assert.equal(snap.platformConfigs.douyin.aiContent, '内容由AI生成')

  for (const accId of [10, 6, 4, 11]) {
    assert.equal(snap.accountOverrides[accId].title, '测试视频标题')
    assert.equal(snap.accountOverrides[accId].description, '模板描述')
    assert.deepEqual(snap.accountOverrides[accId].tags, ['t1', 't2', 't3', 't4', 't5', 't6', 't7'])
  }
  snap.platformConfigs.douyin.tags.pop()
  assert.equal(snap.platformConfigs.bilibili.tags.length, 7)
  assert.equal(snap.accountOverrides[6].tags.length, 7)
  assert.equal(snap.commonConfig.videoLandscape.id, 'vid-1')
  assert.equal(snap.commonConfig.coverLandscape.id, 'cov-1')
})

test('extractOneClickPayload picks longest tags when batchSettings is absent', () => {
  const payload = extractOneClickPayload({
    title: 'T',
    description: 'D',
    account_configs: { tags: ['a', 'b'] },
    platform_configs: {
      '抖音': { tags: ['a', 'b', 'c', 'd', 'e'] },
      'B站': { tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] },
    },
  })
  assert.equal(payload.hasSavedBatchSettings, false)
  assert.deepEqual(payload.tags, ['a', 'b', 'c', 'd', 'e', 'f', 'g'])
})

test('historyVideoSnapshot restores clicked success account without including peers', () => {
  const batch = {
    type: 'video',
    items: [
      {
        id: 'ok-1',
        status: 'success',
        account_id: 1,
        account_configs: {
          title: '成功标题1',
          description: '成功描述1',
          tags: ['t1', 't2'],
          videoLandscape: { id: 'v1', stored_path: 'v1.mp4' },
          coverLandscape: { id: 'c1', stored_path: 'c1.jpg' },
        },
      },
      {
        id: 'ok-2',
        status: 'success',
        account_id: 2,
        account_configs: {
          title: '成功标题2',
          videoLandscape: { id: 'v1', stored_path: 'v1.mp4' },
        },
      },
      {
        id: 'bad-1',
        status: 'failed',
        account_id: 3,
        account_configs: {
          title: '失败标题3',
          videoLandscape: { id: 'v1', stored_path: 'v1.mp4' },
        },
      },
      {
        id: 'pending-1',
        status: 'pending',
        account_id: 1,
        account_configs: {
          title: '等待中',
          videoLandscape: { id: 'v1', stored_path: 'v1.mp4' },
        },
      },
    ],
  }
  const accounts = [
    { id: 1, platform: 'B站' },
    { id: 2, platform: '抖音' },
    { id: 3, platform: '快手' },
  ]
  const defaults = {
    bilibili: { title: '', description: '', tags: [] },
    douyin: { title: '', description: '', tags: [] },
    kuaishou: { title: '', description: '', tags: [] },
  }
  const platformKeys = { 'B站': 'bilibili', '抖音': 'douyin', '快手': 'kuaishou' }

  const restored = historyVideoSnapshot(batch, 'ok-1', accounts, defaults, platformKeys)
  assert.deepEqual(restored.publishAccountIds, [1])
  assert.equal(restored.selectedPlatform, 'bilibili')
  assert.equal(restored.selectedAccountId, 1)
  assert.equal(restored.commonConfig.videoLandscape.id, 'v1')
  assert.equal(restored.commonConfig.coverLandscape.id, 'c1')
  assert.equal(restored.platformConfigs.bilibili.title, '成功标题1')
  assert.equal(restored.platformConfigs.bilibili.description, '成功描述1')
  assert.deepEqual(restored.platformConfigs.bilibili.tags, ['t1', 't2'])
  assert.equal(restored.accountOverrides[2], undefined)
  assert.equal(restored.accountOverrides[3], undefined)

  assert.throws(() => historyVideoSnapshot(batch, 'pending-1', accounts, defaults, platformKeys))
})

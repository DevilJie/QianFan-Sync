export const MEDIA_OVERRIDE_KEYS = [
  'videoLandscape',
  'videoPortrait',
  'coverLandscape',
  'coverPortrait',
  'coverLandscape169',
  'coverPortrait916',
]

export const INTERNAL_CONFIG_KEYS = [
  'thumbnail_path',
  'platform_type',
  'batchSettings',
]

export function sanitizeOverrideMedia(
  accountOverrides,
  platformOverrides,
  accountChecked = {},
  platformChecked = {},
  options = {},
) {
  const { clearAll = false } = options
  const cleanGroup = (map, checkedMap) => {
    for (const [id, ov] of Object.entries(map || {})) {
      if (!ov || typeof ov !== 'object') continue
      for (const k of INTERNAL_CONFIG_KEYS) {
        delete ov[k]
      }
      if (clearAll || !checkedMap?.[id]) {
        for (const k of MEDIA_OVERRIDE_KEYS) {
          delete ov[k]
        }
      }
    }
  }
  cleanGroup(accountOverrides, accountChecked)
  cleanGroup(platformOverrides, platformChecked)
}

export function stripPlatformMediaFields(platformConfigs) {
  for (const cfg of Object.values(platformConfigs || {})) {
    if (!cfg || typeof cfg !== 'object') continue
    for (const k of [...MEDIA_OVERRIDE_KEYS, ...INTERNAL_CONFIG_KEYS]) {
      delete cfg[k]
    }
  }
}

export function limitTags(platform, config, descriptionTopics = 0) {
  let limit = { douyin: 5, kuaishou: 4 }[platform] ?? 10
  if (platform === 'douyin' || platform === 'xiaohongshu') limit -= descriptionTopics
  if (platform === 'douyin') limit -= (config.activityId || []).length
  return (config.tags || []).slice(0, Math.max(0, limit))
}

function _mediaRef(val) {
  if (!val || typeof val !== 'object') return null
  return val.id || val.stored_path || val.url || null
}

// Restore persisted history, never enqueue or include successful peers.
function restoreOne(batch, itemId, accounts, defaults, platformKeys) {
  const item = batch?.items?.find(it => it.id === itemId)
  if (batch?.type !== 'video' || !['failed', 'cancelled', 'success'].includes(item?.status)) {
    throw new Error('只能重新发布已完成（成功、失败或取消）的视频记录')
  }
  const account = accounts.find(a => a.id === item.account_id)
  const platform = account && platformKeys[account.platform]
  if (!platform) throw new Error('原账号已删除或平台不可用，请重新选择账号')
  const cfg = JSON.parse(JSON.stringify(item.account_configs || {}))
  const merged = { ...defaults[platform], ...cfg, scheduleTime: '', enableTimer: false }
  for (const [key, value] of Object.entries(defaults[platform] || {})) {
    if (merged[key] == null || (merged[key] === '' && typeof value === 'string' && value.includes('无需'))) merged[key] = value
  }
  const commonConfig = {}
  for (const key of MEDIA_OVERRIDE_KEYS) {
    commonConfig[key] = cfg[key] || null
  }
  if (!commonConfig.videoLandscape && !commonConfig.videoPortrait) {
    throw new Error('该旧记录未保存视频素材，请在视频发布页重新选择原视频')
  }
  for (const key of [...MEDIA_OVERRIDE_KEYS, ...INTERNAL_CONFIG_KEYS]) {
    delete merged[key]
  }
  return {
    commonConfig, platformConfigs: { [platform]: merged }, platformOverrides: {}, accountOverrides: {},
    platformChecked: {}, accountChecked: {},
    publishAccountIds: [item.account_id], selectedPlatform: platform, selectedAccountId: item.account_id,
    expandedGroups: [platform],
  }
}

export function historyVideoSnapshot(batch, itemId, accounts, defaults, platformKeys) {
  const result = restoreOne(batch, itemId, accounts, defaults, platformKeys)
  result.publishAccountIds = []
  result.platformChecked = {}
  result.accountChecked = {}
  const clickedItem = batch.items.find(it => it.id === itemId)
  const itemsToRestore = clickedItem?.status === 'success'
    ? [clickedItem]
    : batch.items.filter(it => it.status === 'failed' || (it.id === itemId && it.status === 'cancelled'))
  for (const item of itemsToRestore) {
    const state = restoreOne(batch, item.id, accounts, defaults, platformKeys)
    const platform = state.selectedPlatform
    const accountOv = { ...state.platformConfigs[platform] }
    for (const key of MEDIA_OVERRIDE_KEYS) {
      const itemVal = state.commonConfig[key]
      if (itemVal && _mediaRef(itemVal) !== _mediaRef(result.commonConfig[key])) {
        accountOv[key] = itemVal
        result.accountChecked[item.account_id] = true
      }
    }
    result.publishAccountIds.push(item.account_id)
    result.accountOverrides[item.account_id] = accountOv
    result.platformConfigs[platform] = state.platformConfigs[platform]
    if (!result.expandedGroups.includes(platform)) result.expandedGroups.push(platform)
  }
  return result
}

function _cloneValue(v) {
  return v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v
}

export function extractOneClickPayload(record) {
  const cfg = record?.account_configs || {}
  const saved = cfg.batchSettings
  if (saved && typeof saved === 'object') {
    return {
      title: saved.title || record?.title || '',
      description: saved.description ?? record?.description ?? '',
      tags: Array.isArray(saved.tags) ? [...saved.tags] : [],
      scheduleTime: saved.scheduleTime || '',
      covers: saved.covers ? _cloneValue(saved.covers) : null,
      hasSavedBatchSettings: true,
    }
  }
  const tagCandidates = [
    Array.isArray(cfg.tags) ? cfg.tags : [],
    ...Object.values(record?.platform_configs || {}).map(c => (Array.isArray(c?.tags) ? c.tags : [])),
  ]
  let bestTags = []
  for (const list of tagCandidates) {
    if (list.length > bestTags.length) bestTags = list
  }
  return {
    title: record?.title || cfg.title || '',
    description: record?.description || cfg.description || '',
    tags: [...bestTags],
    scheduleTime: cfg.scheduleTime || '',
    covers: null,
    hasSavedBatchSettings: false,
  }
}

export function applyOneClickTemplate({
  record,
  targetPlatformKeys = [],
  platformConfigs,
  accountOverrides,
  defaultPlatformConfigs = {},
  accounts = [],
  getPlatformName,
}) {
  const payload = extractOneClickPayload(record)
  const excluded = new Set([
    ...MEDIA_OVERRIDE_KEYS,
    ...INTERNAL_CONFIG_KEYS,
    'title',
    'description',
    'tags',
    'scheduleTime',
    'enableTimer',
  ])

  for (const pk of targetPlatformKeys) {
    if (!platformConfigs[pk]) {
      platformConfigs[pk] = _cloneValue(defaultPlatformConfigs[pk] || {})
    }
    const pName = getPlatformName?.(pk)
    const histPlatCfg = pName && record?.platform_configs ? record.platform_configs[pName] : null

    platformConfigs[pk].title = payload.title
    platformConfigs[pk].description = payload.description
    platformConfigs[pk].tags = [...payload.tags]
    platformConfigs[pk].scheduleTime = payload.scheduleTime

    const extraFields = {}
    if (histPlatCfg && typeof histPlatCfg === 'object') {
      const defCfg = defaultPlatformConfigs[pk] || {}
      for (const [k, v] of Object.entries(histPlatCfg)) {
        if (excluded.has(k) || v === null || v === undefined) continue
        if (v === '' && typeof defCfg[k] === 'string' && defCfg[k].includes('无需')) continue
        const cloned = _cloneValue(v)
        platformConfigs[pk][k] = cloned
        extraFields[k] = cloned
      }
    }

    if (!pName) continue
    for (const acc of accounts) {
      if (acc.platform !== pName) continue
      if (!accountOverrides[acc.id]) accountOverrides[acc.id] = {}
      const ov = accountOverrides[acc.id]
      ov.title = payload.title
      ov.description = payload.description
      ov.tags = [...payload.tags]
      ov.scheduleTime = payload.scheduleTime
      for (const [k, v] of Object.entries(extraFields)) {
        const isEmpty = v === '' || v === false || (Array.isArray(v) && v.length === 0)
        if (!isEmpty || k in ov) {
          ov[k] = _cloneValue(v)
        }
      }
    }
  }

  return payload
}

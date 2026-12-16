/**
 * 账号级表单覆盖（accountOverrides）的合并与差量写回工具函数。
 *
 * 与后端 services/draft_merge.py 对齐：
 *   - 显式清空的字符串 ''、布尔 false、空数组 [] 都属于有效覆盖值，
 *     不能在合并或同步时被忽略而回退到渠道默认值。
 *   - 当账号表单字段改回与渠道默认值一致时，必须从 accountOverrides 中移除该字段的旧覆盖，
 *     同时保留 MEDIA_KEYS 等非表单字段。
 */

function _cloneFieldValue(value) {
  return Array.isArray(value) ? [...value] : value
}

function _isFieldEqual(a, b) {
  if (a === b) return true
  if (a === null || a === undefined || b === null || b === undefined) return false
  if (typeof a === 'object' || typeof b === 'object') {
    try {
      return JSON.stringify(a) === JSON.stringify(b)
    } catch {
      return false
    }
  }
  return false
}

function _isMediaKey(mediaKeys, key) {
  if (!mediaKeys) return false
  return typeof mediaKeys.has === 'function' ? mediaKeys.has(key) : Boolean(mediaKeys[key])
}

/**
 * 合并渠道默认值与账号覆盖值生成表单状态，过滤掉 MEDIA_KEYS。
 */
export function mergeAccountFormSettings(platform, override, mediaKeys) {
  const merged = {}
  for (const [k, v] of Object.entries(platform || {})) {
    if (_isMediaKey(mediaKeys, k)) continue
    merged[k] = _cloneFieldValue(v)
  }
  if (override && typeof override === 'object') {
    for (const [k, v] of Object.entries(override)) {
      if (_isMediaKey(mediaKeys, k)) continue
      if (v !== undefined && (v !== null || k === 'scheduleTime')) {
        merged[k] = _cloneFieldValue(v)
      }
    }
  }
  return merged
}

/**
 * 计算账号级下一个 accountOverrides 对象：
 *   - 保留 existing 中属于 MEDIA_KEYS 或不在 formVal 中的字段
 *   - formVal 中的非媒体字段若与 platform[key] 不同，写入 next；若已恢复一致，则从 next 删除旧覆盖
 *   - 若 next 为空对象，返回 null
 */
export function computeNextAccountOverride(formVal, platform, existing, mediaKeys) {
  const next = {}
  if (existing && typeof existing === 'object') {
    for (const [k, v] of Object.entries(existing)) {
      if (_isMediaKey(mediaKeys, k) || !(k in (formVal || {}))) {
        next[k] = _cloneFieldValue(v)
      }
    }
  }

  for (const [key, val] of Object.entries(formVal || {})) {
    if (_isMediaKey(mediaKeys, key)) continue
    if (!_isFieldEqual(val, platform?.[key])) {
      next[key] = _cloneFieldValue(val)
    }
  }

  return Object.keys(next).length > 0 ? next : null
}

/**
 * 勾选账号变化后，校对当前激活的平台/账号选区。
 * 当原本正在编辑的账号/平台被取消勾选时，自动切换到剩余/新选的可用账号，
 * 避免中间编辑区继续停留在已移除账号的表单上。
 */
export function resolveActiveSelectionAfterAccountChange({
  selectedPlatform,
  selectedAccountId,
  nextIds,
  addedPlatformKeys,
  accountGroups,
}) {
  const idSet = new Set(nextIds || [])
  const availableGroups = (accountGroups || []).filter(g =>
    (g.accounts || []).some(a => idSet.has(a.id))
  )

  if (availableGroups.length === 0) {
    return {
      selectedPlatform: null,
      selectedAccountId: null,
      changed: selectedPlatform !== null || selectedAccountId !== null,
    }
  }

  let isCurrentValid = false
  if (selectedAccountId != null) {
    isCurrentValid =
      idSet.has(selectedAccountId) &&
      availableGroups.some(
        g =>
          g.key === selectedPlatform &&
          (g.accounts || []).some(a => a.id === selectedAccountId)
      )
  } else if (selectedPlatform != null) {
    isCurrentValid = availableGroups.some(g => g.key === selectedPlatform)
  }

  if (isCurrentValid) {
    return { selectedPlatform, selectedAccountId, changed: false }
  }

  const samePlatformGroup =
    selectedPlatform != null
      ? availableGroups.find(g => g.key === selectedPlatform)
      : null
  const addedSet = new Set(addedPlatformKeys || [])
  const targetGroup =
    samePlatformGroup ||
    availableGroups.find(g => addedSet.has(g.key)) ||
    availableGroups[0]
  const firstAcc = (targetGroup.accounts || []).find(a => idSet.has(a.id)) || null

  return {
    selectedPlatform: targetGroup.key,
    selectedAccountId: firstAcc?.id ?? null,
    changed: true,
  }
}

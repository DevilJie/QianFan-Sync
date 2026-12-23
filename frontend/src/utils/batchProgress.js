export function shouldAutoExpandGroup(items) {
  return Array.isArray(items) && items.some(it => it?.status === 'running' || it?.status === 'failed')
}

export function collectFailedItems(batches) {
  if (!Array.isArray(batches)) return []
  const result = []
  for (const batch of batches) {
    if (!batch || !Array.isArray(batch.items)) continue
    for (const item of batch.items) {
      if (item?.status === 'failed') {
        result.push({ batchId: batch.id, item })
      }
    }
  }
  return result
}

export function markTaskQueuedInBatches(batches, taskId) {
  if (!Array.isArray(batches) || !taskId) return false
  for (const batch of batches) {
    if (!batch || !Array.isArray(batch.items)) continue
    const target = batch.items.find(it => it?.id === taskId)
    if (target) {
      target.status = 'queued'
      target.error_message = ''
      target.publish_url = ''
      return true
    }
  }
  return false
}

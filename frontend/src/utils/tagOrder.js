export function reorderTags(tags, fromIndex, toIndex) {
  if (!Array.isArray(tags)) return []
  const length = tags.length
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= length ||
    toIndex >= length ||
    fromIndex === toIndex
  ) {
    return [...tags]
  }
  const next = [...tags]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  return next
}

export function computeDropTargetIndex(fromIndex, hoverIndex, placement, length) {
  if (
    !Number.isInteger(length) ||
    length <= 1 ||
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(hoverIndex) ||
    fromIndex < 0 ||
    hoverIndex < 0 ||
    fromIndex >= length ||
    hoverIndex >= length
  ) {
    return fromIndex
  }
  const insertSlot = placement === 'after' ? hoverIndex + 1 : hoverIndex
  const rawTarget = fromIndex < insertSlot ? insertSlot - 1 : insertSlot
  return Math.max(0, Math.min(length - 1, rawTarget))
}

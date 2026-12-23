<template>
  <div
    v-if="tags.length > 0"
    class="draggable-tags-list"
    @dragover="onContainerDragOver"
    @drop="onContainerDrop"
    @dragleave="onContainerDragLeave"
  >
    <span
      v-for="(tag, index) in tags"
      :key="`${tag}::${index}`"
      class="draggable-tag-item"
      :class="{
        'is-draggable': canDrag,
        'is-dragging': dragIndex === index,
        'is-drop-before': dropIndicator.index === index && dropIndicator.placement === 'before',
        'is-drop-after': dropIndicator.index === index && dropIndicator.placement === 'after',
      }"
      :draggable="canDrag && closeBlockedIndex !== index"
      @mouseover="onTagMouseOver($event, index)"
      @mouseleave="onTagMouseLeave(index)"
      @mousedown="onTagMouseDown($event, index)"
      @mouseup="onTagMouseUp($event, index)"
      @dragstart="onDragStart($event, index)"
      @dragover="onTagDragOver($event, index)"
      @drop="onTagDrop($event, index)"
      @dragend="onDragEnd"
    >
      <el-tag
        :closable="!disabled"
        :size="size"
        :disable-transitions="true"
        @close="removeAt(index)"
      >{{ prefix }}{{ tag }}</el-tag>
    </span>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { computeDropTargetIndex, reorderTags } from '@/utils/tagOrder'

const TAG_DRAG_MIME = 'application/x-qianfan-tag-index'

const props = defineProps({
  modelValue: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false },
  prefix: { type: String, default: '#' },
  size: { type: String, default: 'small' },
})

const emit = defineEmits(['update:modelValue'])

const tags = computed(() => (Array.isArray(props.modelValue) ? props.modelValue : []))
const canDrag = computed(() => !props.disabled && tags.value.length > 1)

const dragIndex = ref(null)
const dropIndicator = ref({ index: null, placement: null })
const closeBlockedIndex = ref(null)
let pointerDownOnClose = false

function clearDropIndicator() {
  if (dropIndicator.value.index !== null || dropIndicator.value.placement !== null) {
    dropIndicator.value = { index: null, placement: null }
  }
}

function resetDragState() {
  dragIndex.value = null
  clearDropIndicator()
  closeBlockedIndex.value = null
  pointerDownOnClose = false
}

function onTagMouseOver(e, index) {
  const isOverClose = Boolean(e.target?.closest?.('.el-tag__close'))
  if (isOverClose) {
    closeBlockedIndex.value = index
  } else if (closeBlockedIndex.value === index && !pointerDownOnClose) {
    closeBlockedIndex.value = null
  }
  e.currentTarget.draggable = canDrag.value && !isOverClose && !(pointerDownOnClose && closeBlockedIndex.value === index)
}

function onTagMouseLeave(index) {
  if (closeBlockedIndex.value === index) {
    closeBlockedIndex.value = null
  }
}

function onTagMouseDown(e, index) {
  const isOnClose = Boolean(e.target?.closest?.('.el-tag__close'))
  pointerDownOnClose = isOnClose
  if (isOnClose) {
    closeBlockedIndex.value = index
    e.currentTarget.draggable = false
  }
}

function onTagMouseUp(e, index) {
  pointerDownOnClose = false
  const isOverClose = Boolean(e.target?.closest?.('.el-tag__close'))
  if (!isOverClose && closeBlockedIndex.value === index) {
    closeBlockedIndex.value = null
  }
  e.currentTarget.draggable = canDrag.value && !isOverClose
}

function getPlacementFromPointer(e, el) {
  const rect = el.getBoundingClientRect()
  return e.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
}

function onDragStart(e, index) {
  if (!canDrag.value || pointerDownOnClose) {
    e.preventDefault()
    pointerDownOnClose = false
    return
  }
  e.stopPropagation()
  dragIndex.value = index
  clearDropIndicator()
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(TAG_DRAG_MIME, String(index))
    e.dataTransfer.setData('text/plain', String(tags.value[index] ?? ''))
  }
}

function onTagDragOver(e, index) {
  if (dragIndex.value === null) return
  e.preventDefault()
  e.stopPropagation()
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = 'move'
  }
  const placement = getPlacementFromPointer(e, e.currentTarget)
  const targetIndex = computeDropTargetIndex(dragIndex.value, index, placement, tags.value.length)
  if (targetIndex === dragIndex.value) {
    clearDropIndicator()
  } else if (dropIndicator.value.index !== index || dropIndicator.value.placement !== placement) {
    dropIndicator.value = { index, placement }
  }
}

function onTagDrop(e, index) {
  if (dragIndex.value === null) return
  e.preventDefault()
  e.stopPropagation()
  const from = dragIndex.value
  const placement = getPlacementFromPointer(e, e.currentTarget)
  const targetIndex = computeDropTargetIndex(from, index, placement, tags.value.length)
  if (targetIndex !== from) {
    emit('update:modelValue', reorderTags(tags.value, from, targetIndex))
  }
  resetDragState()
}

function onContainerDragOver(e) {
  if (dragIndex.value === null) return
  e.preventDefault()
  e.stopPropagation()
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = 'move'
  }
  if (e.target === e.currentTarget && tags.value.length > 0) {
    const lastIndex = tags.value.length - 1
    const items = e.currentTarget.querySelectorAll('.draggable-tag-item')
    const lastEl = items[lastIndex]
    const lastRect = lastEl?.getBoundingClientRect()
    const isPastLast = !lastRect || e.clientY > lastRect.bottom || (e.clientY >= lastRect.top && e.clientX >= lastRect.right)
    if (isPastLast) {
      const targetIndex = computeDropTargetIndex(dragIndex.value, lastIndex, 'after', tags.value.length)
      if (targetIndex === dragIndex.value) {
        clearDropIndicator()
      } else if (dropIndicator.value.index !== lastIndex || dropIndicator.value.placement !== 'after') {
        dropIndicator.value = { index: lastIndex, placement: 'after' }
      }
    }
  }
}

function onContainerDrop(e) {
  if (dragIndex.value === null) return
  e.preventDefault()
  e.stopPropagation()
  const from = dragIndex.value
  if (dropIndicator.value.index !== null) {
    const targetIndex = computeDropTargetIndex(
      from,
      dropIndicator.value.index,
      dropIndicator.value.placement,
      tags.value.length
    )
    if (targetIndex !== from) {
      emit('update:modelValue', reorderTags(tags.value, from, targetIndex))
    }
  }
  resetDragState()
}

function onContainerDragLeave(e) {
  if (dragIndex.value === null) return
  if (!e.currentTarget.contains(e.relatedTarget)) {
    clearDropIndicator()
  }
}

function onDragEnd() {
  resetDragState()
}

function removeAt(index) {
  if (props.disabled) return
  emit('update:modelValue', tags.value.filter((_, i) => i !== index))
  resetDragState()
}
</script>

<style lang="scss" scoped>
@use '@/styles/variables.scss' as *;

.draggable-tags-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.draggable-tag-item {
  position: relative;
  display: inline-flex;
  transition: opacity 0.15s ease;

  :deep(.el-tag--small.is-closable) {
    padding-right: 2px;
  }

  :deep(.el-tag__close) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    margin-left: 2px;
    border-radius: 50%;
    flex-shrink: 0;
    cursor: pointer;

    .el-icon {
      width: 12px;
      height: 12px;
      font-size: 11px;
      pointer-events: none;
    }
  }

  &.is-draggable {
    cursor: grab;
    user-select: none;

    :deep(.el-tag) {
      cursor: grab;
    }

    :deep(.el-tag__close) {
      cursor: pointer;
    }
  }

  &.is-dragging {
    opacity: 0.35;
    cursor: grabbing;

    :deep(.el-tag) {
      cursor: grabbing;
    }
  }

  &.is-drop-before::before,
  &.is-drop-after::after {
    content: '';
    position: absolute;
    top: -2px;
    bottom: -2px;
    width: 2px;
    border-radius: 2px;
    background: $brand-start;
    box-shadow: 0 0 6px rgba($brand-start, 0.75);
    pointer-events: none;
  }

  &.is-drop-before::before {
    left: -4px;
  }

  &.is-drop-after::after {
    right: -4px;
  }
}
</style>

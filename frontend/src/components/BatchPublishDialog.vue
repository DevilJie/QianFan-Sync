<template>
  <el-dialog
    :model-value="modelValue"
    title="批量发布进度"
    width="500px"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    :show-close="false"
    class="batch-progress-dialog"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <div class="publish-progress">
      <el-progress
        :percentage="progress"
        :status="progress === 100 ? 'success' : ''"
      />
      <div v-if="currentAccount" class="current-publishing">
        正在发布：{{ currentAccount }}
      </div>

      <div class="publish-results" v-if="results.length > 0">
        <div
          v-for="(result, index) in results"
          :key="result.accountId ?? index"
          :class="['result-item', isFailedResult(result) ? 'error' : result.status]"
        >
          <el-icon v-if="result.status === 'success'"><Check /></el-icon>
          <el-icon v-else-if="isFailedResult(result)"><Close /></el-icon>
          <el-icon v-else><InfoFilled /></el-icon>
          <span v-if="result.platform" class="result-platform">{{ result.platform }}</span>
          <span class="result-label">{{ result.label }}</span>
          <span class="result-message" :title="result.message">{{ result.message }}</span>
          <button
            v-if="isFailedResult(result) && result.retryable"
            type="button"
            class="result-retry"
            :disabled="progress < 100 || result.retrying"
            @click="$emit('retry', result)"
          >
            <el-icon :class="{ spin: result.retrying }"><RefreshRight /></el-icon>
            <span>{{ result.retrying ? '重发中…' : '重发' }}</span>
          </button>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="dialog-footer-right">
        <el-button @click="$emit('cancel')" :disabled="progress === 100">取消发布</el-button>
        <el-button
          v-if="progress === 100"
          type="primary"
          :disabled="hasRetrying"
          @click="$emit('update:modelValue', false)"
        >关闭</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed } from 'vue'
import { Check, Close, InfoFilled, RefreshRight } from '@element-plus/icons-vue'

const props = defineProps({
  modelValue: { type: Boolean, required: true },
  progress: { type: Number, default: 0 },
  results: { type: Array, default: () => [] },
  currentAccount: { type: String, default: '' },
})

defineEmits(['update:modelValue', 'cancel', 'retry'])

function isFailedResult(result) {
  return result?.status === 'error' || result?.status === 'fail'
}

const hasRetrying = computed(() => props.results.some(r => r?.retrying))
</script>

<style lang="scss" scoped>
@use '@/styles/variables.scss' as *;

.batch-progress-dialog {
  .publish-progress {
    padding: 12px 0;

    .current-publishing {
      margin: 16px 0;
      text-align: center;
      color: $text-secondary;
      font-size: 14px;
    }

    .publish-results {
      margin-top: 20px;
      border-top: 1px solid rgba($overlay-rgb, 0.06);
      padding-top: 16px;
      max-height: 300px;
      overflow-y: auto;

      .result-item {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 0;
        color: $text-secondary;

        > .el-icon { flex-shrink: 0; }
        .result-platform {
          flex-shrink: 0;
          font-size: 11px;
          padding: 1px 6px;
          border-radius: 4px;
          background: rgba($overlay-rgb, 0.08);
          color: $text-secondary;
        }
        .result-label { flex-shrink: 0; font-weight: 600; color: $popper-text; }
        .result-message {
          flex: 1;
          min-width: 0;
          color: $text-muted;
          font-size: 13px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .result-retry {
          flex-shrink: 0;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 3px 9px;
          border-radius: 6px;
          font-size: 12px;
          line-height: 1.2;
          border: 1px solid color-mix(in srgb, $brand-start 55%, transparent);
          background: color-mix(in srgb, $brand-start 16%, transparent);
          color: #c4b5fd;
          cursor: pointer;
          transition: all 0.15s ease;

          &:hover:not(:disabled) {
            background: $brand-start;
            border-color: $brand-start;
            color: #fff;
          }

          &:disabled {
            opacity: 0.55;
            cursor: not-allowed;
          }
        }

        &.success { > .el-icon, .result-label { color: $success-color; } }
        &.error { > .el-icon, .result-label { color: $danger-color; } }
        &.cancelled { color: $text-muted; .result-label { color: $text-muted; } }
      }
    }
  }
}

.dialog-footer-right { display: flex; justify-content: flex-end; gap: 8px; }

.spin {
  animation: spin-rotate 1s linear infinite;
}

@keyframes spin-rotate {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>

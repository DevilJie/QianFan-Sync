<template>
  <el-dialog
    v-model="visible"
    width="960px"
    class="cover-editor-dialog"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    @closed="onClosed"
    append-to-body
  >
    <template #header>
      <div class="ce-dialog-header">
        <span class="ce-dialog-title">编辑封面</span>
        <el-tooltip content="引导" placement="top">
          <button class="ce-guide-help" type="button" @click="startGuide">?</button>
        </el-tooltip>
      </div>
    </template>

    <div class="cover-editor-body">
      <!-- 左侧：裁剪画布（主体） -->
      <div class="editor-crop">
        <div class="crop-area" data-tour="ce-canvas">
          <div v-if="!currentImageSrc" class="crop-empty">
            <el-icon :size="32"><Picture /></el-icon>
            <span>{{ fillAllMode ? '上传一张图片，其余尺寸自动裁剪填充' : '选择右侧时间轴帧、上传图片或从素材库选取' }}</span>
          </div>
          <div
            v-else
            class="crop-canvas-wrap"
            ref="canvasWrapRef"
            @wheel.prevent="onWheel"
          >
            <canvas
              ref="cropCanvasRef"
              class="crop-canvas"
              @pointerdown="onBackdropPointerDown"
            ></canvas>
            <div
              class="crop-selection"
              :style="cropSelectionStyle"
              @pointerdown.stop="onBoxPointerDown"
            >
              <div class="crop-grid-lines"></div>
              <div class="crop-ratio-badge">{{ currentRatioLabel }}</div>
              <div
                v-for="handle in ['nw', 'ne', 'sw', 'se']"
                :key="handle"
                :class="['crop-handle', `handle-${handle}`]"
                @pointerdown.stop="onHandlePointerDown($event, handle)"
              ></div>
            </div>
          </div>
        </div>
        <div v-if="currentImageSrc" class="crop-hint">拖动选框 · 四角缩放 · 框外重绘 · 滚轮缩放</div>
      </div>

      <!-- 右侧：尺寸 tab + 时间轴 + 操作（侧栏） -->
      <div class="editor-sidebar">
        <!-- 尺寸 tab -->
        <div class="sidebar-block">
          <div class="sidebar-label">封面尺寸</div>
          <div class="ratio-tabs" data-tour="ce-ratio-tabs">
            <button
              v-for="r in ratioTabs"
              :key="r"
              :class="['ratio-tab', { active: activeTab === r }]"
              @click="switchTab(r)"
            >{{ r }}</button>
          </div>
          <div v-if="fillAllMode" class="sidebar-hint">
            只需上传 1 张，其余尺寸将按默认裁剪自动填充
          </div>
        </div>

        <!-- Timeline -->
        <div class="sidebar-block" data-tour="ce-timeline" v-if="frames.length > 0">
          <div class="sidebar-label">
            视频时间轴
            <span class="sidebar-hint">拖动选帧</span>
          </div>
          <VideoTimeline :frames="frames" :duration="videoDuration" :extracting="extracting" v-model="selectedSecond" @update:modelValue="onTimelineSelect" />
        </div>

        <!-- 裁剪缩放 -->
        <div class="sidebar-block" v-if="currentImageSrc">
          <div class="sidebar-label">
            裁剪缩放
            <span class="sidebar-hint">{{ currentZoom.toFixed(1) }}x</span>
          </div>
          <div class="crop-zoom-row">
            <el-slider
              v-model="currentZoom"
              :min="1"
              :max="5"
              :step="0.05"
              :show-tooltip="false"
              size="small"
              class="crop-zoom-slider"
            />
            <button type="button" class="reset-crop-btn" @click="resetActiveCrop">
              <el-icon :size="13"><RefreshLeft /></el-icon>
              <span>重置选框</span>
            </button>
          </div>
        </div>

        <!-- 图片来源 -->
        <div class="sidebar-block">
          <div class="sidebar-label">图片来源</div>
          <div class="editor-actions" data-tour="ce-upload">
            <button class="action-btn action-upload" @click="triggerLocalUpload">
              <el-icon :size="16"><Upload /></el-icon>
              <span>上传图片</span>
            </button>
            <button class="action-btn action-material" @click="materialSelectRef?.open()">
              <el-icon :size="16"><PictureFilled /></el-icon>
              <span>素材库</span>
            </button>
          </div>
        </div>
      </div>

      <input ref="fileInputRef" type="file" accept="image/*" style="display: none" @change="onLocalFileSelected" />
      <MaterialSelectDialog ref="materialSelectRef" filter-type="image" @select="onMaterialSelect" />
    </div>

    <template #footer>
      <div class="dialog-footer">
        <el-button @click="visible = false">取消</el-button>
        <el-button type="primary" @click="confirmCrop">
          <el-icon><Check /></el-icon> {{ fillAllMode ? '确认并填充其余尺寸' : '确认裁剪' }}
        </el-button>
      </div>
    </template>
  </el-dialog>

  <!-- 弹窗新手引导（teleport 到 body，仅标题栏「?」按钮按需查看） -->
  <GuideTour ref="ceTourRef" :steps="coverEditorGuideSteps" />
</template>

<script setup>
import { ref, reactive, computed, nextTick, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Upload, Picture, PictureFilled, Check, RefreshLeft } from '@element-plus/icons-vue'
import { materialsApi } from '@/api/materials'
import { getFileUrl } from '@/utils/storage'
import { frameApi } from '@/api/frame'
import { isProtectedUserCover } from '@/utils/coverSync'
import {
  initCropBox,
  moveCropBox,
  resizeCropBox,
  drawCropBoxFromAnchor,
  scaleCropBoxToZoom,
  getCropZoom,
} from '@/utils/coverCropBox'
import VideoTimeline from './VideoTimeline.vue'
import MaterialSelectDialog from './MaterialSelectDialog.vue'
import GuideTour from '@/components/GuideTour.vue'
import { coverEditorGuideSteps } from '@/config/guides'

const props = defineProps({
  videoLandscape: { type: Object, default: null },
  videoPortrait: { type: Object, default: null },
  // 当前弹窗方向：'landscape'（横版）或 'portrait'（竖版）
  orientation: { type: String, default: 'landscape' },
  // 主尺寸封面（横版=4:3，竖版=3:4）
  coverPrimary: { type: Object, default: null },
  // 次尺寸封面（横版=16:9，竖版=9:16）
  coverSecondary: { type: Object, default: null },
  // 文章发布「一次上传填满全部尺寸」模式：传入 4 个比例，
  // 弹窗一次管理全部，缺失的比例用已有图片自动居中裁剪补齐。
  // 不传（视频发布）则沿用「每个比例都必须手动设置」的原逻辑。
  allRatios: { type: Array, default: () => [] },
  // allRatios 模式下按比例回填已有封面：{ '4:3': cover, '16:9': cover, ... }
  coversByRatio: { type: Object, default: null },
})

const emit = defineEmits(['coverSaved'])

const visible = ref(false)
// 当前编辑方向（由 open(orientation) 同步设置，不依赖 props 异步更新，避免切换横竖版时 ratio 错乱）
const activeOrientation = ref('landscape')

// 文章「一次上传填满」模式：4 个比例由同一个弹窗管理
const fillAllMode = computed(() => props.allRatios.length > 0)

// 比例 → 方向（决定裁剪目标边长：横版定宽 1920 / 竖版定高 1920）
function orientationForRatio(ratio) {
  return ratio === '3:4' || ratio === '9:16' ? 'portrait' : 'landscape'
}

// 根据方向决定尺寸 tab（一次上传模式下直接用全部比例）
const ratioTabs = computed(() =>
  fillAllMode.value
    ? props.allRatios
    : activeOrientation.value === 'portrait' ? ['3:4', '9:16'] : ['4:3', '16:9']
)
// 主尺寸对应的 ratio（第一个 tab）
const primaryRatio = computed(() => ratioTabs.value[0])
const secondaryRatio = computed(() => ratioTabs.value[1])

const frames = ref([])
const videoDuration = ref(0)
const selectedSecond = ref(0)
const extracting = ref(false)
let pollingTimer = null

const cropCanvasRef = ref(null)
const canvasWrapRef = ref(null)
const fileInputRef = ref(null)
const materialSelectRef = ref(null)
const dragState = ref(null)
const blobUrls = new Set()

function trackBlobUrl(url) {
  if (typeof url === 'string' && url.startsWith('blob:')) {
    blobUrls.add(url)
  }
  return url
}

function revokeAllBlobUrls() {
  for (const url of blobUrls) {
    try { URL.revokeObjectURL(url) } catch { /* ignore */ }
  }
  blobUrls.clear()
}

// 每个 ratio 一个独立的裁剪面板状态（图片源、自然像素裁剪框各自隔离）
const panels = reactive({})
const activeTab = ref('4:3')

// 当前激活面板（便捷访问）
const activePanel = computed(() => panels[activeTab.value])

const currentRatioLabel = computed(() => activeTab.value)
const currentImageSrc = computed(() => activePanel.value?.imageSrc || '')

const aspectRatio = computed(() => {
  const [w, h] = currentRatioLabel.value.split(':').map(Number)
  return w / h
})

const currentZoom = computed({
  get() {
    const p = activePanel.value
    if (!p || !p.img) return 1
    return getCropZoom(p.cropRect, p.img.width, p.img.height, aspectRatio.value)
  },
  set(val) {
    const p = activePanel.value
    if (!p || !p.img) return
    const cx = p.cropRect.x + p.cropRect.w / 2
    const cy = p.cropRect.y + p.cropRect.h / 2
    p.cropRect = scaleCropBoxToZoom(p.cropRect, val, cx, cy, p.img.width, p.img.height, aspectRatio.value)
    p.manuallySet = true
    p.dirty = true
  },
})

// 裁剪框直接映射自自然像素坐标 × displayScale
const cropSelectionStyle = computed(() => {
  const p = activePanel.value
  if (!p || !p.img) return { left: '0px', top: '0px', width: '0px', height: '0px' }
  const s = p.displayScale
  return {
    left: p.cropRect.x * s + 'px',
    top: p.cropRect.y * s + 'px',
    width: p.cropRect.w * s + 'px',
    height: p.cropRect.h * s + 'px',
  }
})

function open(orientation) {
  activeOrientation.value = orientation || 'landscape'
  // 重置：每个 ratio 一个独立面板（自然像素 cropRect）
  Object.keys(panels).forEach((k) => delete panels[k])
  ratioTabs.value.forEach((r) => {
    panels[r] = {
      imageSrc: '',
      img: null,
      displayScale: 1,
      cropRect: { x: 0, y: 0, w: 0, h: 0 },
      manuallySet: false,
      hadCustomCover: isProtectedUserCover(coverForTab(r)),
      dirty: false,
      sourceFile: null,
      sourceStoredPath: '',
      fromFrame: undefined,
    }
  })
  activeTab.value = fillAllMode.value
    ? (ratioTabs.value.find((r) => orientationForRatio(r) === activeOrientation.value) || primaryRatio.value)
    : primaryRatio.value
  visible.value = true
  loadFrames()
  // 等 canvas 挂载后，为已有 cover 的面板加载图片
  nextTick(() => ratioTabs.value.forEach((r) => maybeLoadPanelCover(r)))
}

function currentVideoMaterialId() {
  return props.videoLandscape?.id || props.videoPortrait?.id || ''
}

async function loadFrames() {
  const materialId = currentVideoMaterialId()
  if (!materialId) return
  stopPolling()
  try {
    extracting.value = true
    const resp = await frameApi.extractFrames(materialId)
    if (resp.data) {
      frames.value = resp.data.frames || []
      videoDuration.value = resp.data.duration || 0
      if (resp.data.status === 'processing') {
        startPolling(materialId)
      } else {
        extracting.value = false
      }
    }
  } catch {
    extracting.value = false
  }
}

function startPolling(materialId) {
  pollingTimer = setInterval(async () => {
    try {
      const resp = await frameApi.getFrames(materialId)
      if (resp.data) {
        frames.value = resp.data.frames || []
        videoDuration.value = resp.data.duration || 0
        if (resp.data.status === 'done') {
          stopPolling()
          extracting.value = false
        }
      }
    } catch {
      stopPolling()
      extracting.value = false
    }
  }, 1500)
}

function stopPolling() {
  if (pollingTimer) {
    clearInterval(pollingTimer)
    pollingTimer = null
  }
}

// 当前 ratio 对应的封面 prop（用于打开时回填已有封面）
function coverForTab(ratio) {
  if (fillAllMode.value) return props.coversByRatio?.[ratio] || null
  return ratio === secondaryRatio.value ? props.coverSecondary : props.coverPrimary
}

// 若该面板还没有图、但已有 cover，则优先加载未裁剪原图（_sourceStoredPath > _fromFrame > url）
function maybeLoadPanelCover(ratio) {
  const p = panels[ratio]
  if (!p || p.imageSrc) return
  const cover = coverForTab(ratio)
  if (!cover) return
  if (cover._sourceStoredPath) {
    loadImageToPanel(ratio, getFileUrl(cover._sourceStoredPath), {
      markManual: false,
      sourceFile: null,
      sourceStoredPath: cover._sourceStoredPath,
      fromFrame: cover._fromFrame,
    })
    return
  }
  if (cover.url) {
    let src = cover.url
    if (cover._fromFrame !== undefined) {
      const materialId = currentVideoMaterialId()
      if (materialId) src = frameApi.getFrameImageUrl(materialId, cover._fromFrame, false)
    }
    loadImageToPanel(ratio, src, {
      markManual: false,
      sourceFile: null,
      sourceStoredPath: cover.stored_path || '',
      fromFrame: cover._fromFrame,
    })
  }
}

// 切换 tab：直接切 activeTab，把该面板的图重画到 canvas
function switchTab(tab) {
  if (tab === activeTab.value) return
  activeTab.value = tab
  nextTick(() => redrawActivePanel())
}

// 为某面板加载图片
function loadImageToPanel(ratio, src, { markManual = false, sourceFile = null, sourceStoredPath = '', fromFrame = undefined } = {}) {
  const p = panels[ratio]
  if (!p) return
  p.imageSrc = src
  const img = new Image()
  if (!src.startsWith('blob:')) {
    img.crossOrigin = 'anonymous'
  }
  img.onload = () => {
    if (p.imageSrc !== src) return
    p.img = img
    p.sourceFile = sourceFile
    p.sourceStoredPath = sourceStoredPath
    p.fromFrame = fromFrame
    if (markManual) {
      p.manuallySet = true
      p.dirty = true
    }
    initPanelCropRect(ratio, img)
    if (ratio === activeTab.value) nextTick(() => redrawActivePanel())
  }
  img.onerror = () => {
    if (p.imageSrc === src) {
      ElMessage.error('图片加载失败')
    }
  }
  img.src = src
}

// 计算某面板的裁剪框（自然像素坐标，居中、撑满最大、锁定该 ratio）
function initPanelCropRect(ratio, img) {
  const p = panels[ratio]
  if (!p || !img) return
  const [w, h] = ratio.split(':').map(Number)
  p.cropRect = initCropBox(img.width, img.height, w / h)
}

function resetActiveCrop() {
  const p = activePanel.value
  if (!p || !p.img) return
  initPanelCropRect(activeTab.value, p.img)
  p.manuallySet = true
  p.dirty = true
}

// 把当前激活面板的图重画到 canvas（始终完整显示原图，无 transform）
function redrawActivePanel() {
  const canvas = cropCanvasRef.value
  const p = activePanel.value
  if (!canvas || !p || !p.img) return
  const maxW = 540
  const maxH = 400
  const scale = Math.min(maxW / p.img.width, maxH / p.img.height, 1)
  p.displayScale = scale
  canvas.width = Math.round(p.img.width * scale)
  canvas.height = Math.round(p.img.height * scale)
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(p.img, 0, 0, canvas.width, canvas.height)
}

function onTimelineSelect(seconds) {
  const materialId = currentVideoMaterialId()
  const url = frameApi.getFrameImageUrl(materialId, seconds, false)
  loadImageToPanel(activeTab.value, url, { markManual: true, sourceFile: null, sourceStoredPath: '', fromFrame: seconds })
}

function onMaterialSelect(material) {
  const url = material.url || getFileUrl(material.stored_path)
  loadImageToPanel(activeTab.value, url, { markManual: true, sourceFile: null, sourceStoredPath: material.stored_path || '', fromFrame: undefined })
}

function triggerLocalUpload() { fileInputRef.value?.click() }

function onLocalFileSelected(e) {
  const file = e.target.files?.[0]
  if (!file) return
  const url = trackBlobUrl(URL.createObjectURL(file))
  loadImageToPanel(activeTab.value, url, { markManual: true, sourceFile: file, sourceStoredPath: '', fromFrame: undefined })
  e.target.value = ''
}

function attachDragListeners(onMove) {
  const handleMove = (ev) => {
    if (!dragState.value) return
    onMove(ev)
  }
  const handleUp = () => {
    dragState.value = null
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', handleUp)
    window.removeEventListener('pointercancel', handleUp)
  }
  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', handleUp)
  window.addEventListener('pointercancel', handleUp)
}

// 滚轮缩放裁剪选框：以鼠标位置在原图中的坐标为锚点
function onWheel(e) {
  const p = activePanel.value
  const canvas = cropCanvasRef.value
  if (!p || !p.img || !canvas) return
  const rect = canvas.getBoundingClientRect()
  const anchorImgX = (e.clientX - rect.left) / p.displayScale
  const anchorImgY = (e.clientY - rect.top) / p.displayScale
  const oldZoom = getCropZoom(p.cropRect, p.img.width, p.img.height, aspectRatio.value)
  const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12
  const newZoom = Math.max(1, Math.min(5, oldZoom * factor))
  if (Math.abs(newZoom - oldZoom) < 1e-4) return
  p.cropRect = scaleCropBoxToZoom(p.cropRect, newZoom, anchorImgX, anchorImgY, p.img.width, p.img.height, aspectRatio.value)
  p.manuallySet = true
  p.dirty = true
}

// 拖动裁剪框内部：平移裁剪框
function onBoxPointerDown(e) {
  const p = activePanel.value
  if (!p || !p.img) return
  e.preventDefault()
  dragState.value = {
    mode: 'move',
    startX: e.clientX,
    startY: e.clientY,
    origBox: { ...p.cropRect },
  }
  attachDragListeners((ev) => {
    const pp = activePanel.value
    if (!pp || !pp.img || !dragState.value) return
    const dxImg = (ev.clientX - dragState.value.startX) / pp.displayScale
    const dyImg = (ev.clientY - dragState.value.startY) / pp.displayScale
    pp.cropRect = moveCropBox(dragState.value.origBox, dxImg, dyImg, pp.img.width, pp.img.height)
    pp.manuallySet = true
    pp.dirty = true
  })
}

// 拖动四角手柄：锁定比例缩放裁剪框
function onHandlePointerDown(e, handle) {
  const p = activePanel.value
  if (!p || !p.img) return
  e.preventDefault()
  dragState.value = {
    mode: 'resize',
    handle,
    startX: e.clientX,
    startY: e.clientY,
    origBox: { ...p.cropRect },
  }
  attachDragListeners((ev) => {
    const pp = activePanel.value
    if (!pp || !pp.img || !dragState.value) return
    const dxImg = (ev.clientX - dragState.value.startX) / pp.displayScale
    const dyImg = (ev.clientY - dragState.value.startY) / pp.displayScale
    pp.cropRect = resizeCropBox(dragState.value.origBox, handle, dxImg, dyImg, pp.img.width, pp.img.height, aspectRatio.value)
    pp.manuallySet = true
    pp.dirty = true
  })
}

// 在裁剪框外部按住拖动：自由框选新裁剪区域（锁定比例）
function onBackdropPointerDown(e) {
  const p = activePanel.value
  const canvas = cropCanvasRef.value
  if (!p || !p.img || !canvas) return
  e.preventDefault()
  const rect = canvas.getBoundingClientRect()
  const anchorX = (e.clientX - rect.left) / p.displayScale
  const anchorY = (e.clientY - rect.top) / p.displayScale
  dragState.value = {
    mode: 'draw',
    startX: e.clientX,
    startY: e.clientY,
    anchorX,
    anchorY,
    moved: false,
  }
  attachDragListeners((ev) => {
    const pp = activePanel.value
    if (!pp || !pp.img || !dragState.value) return
    const dist = Math.hypot(ev.clientX - dragState.value.startX, ev.clientY - dragState.value.startY)
    if (!dragState.value.moved && dist < 4) return
    dragState.value.moved = true
    const curX = (ev.clientX - rect.left) / pp.displayScale
    const curY = (ev.clientY - rect.top) / pp.displayScale
    pp.cropRect = drawCropBoxFromAnchor(dragState.value.anchorX, dragState.value.anchorY, curX, curY, pp.img.width, pp.img.height, aspectRatio.value)
    pp.manuallySet = true
    pp.dirty = true
  })
}

// 裁剪单个面板并上传，返回 coverData
async function cropAndUploadPanel(ratio, uploadedRawMap) {
  const p = panels[ratio]
  if (!p || !p.img) return null
  const [rw, rh] = ratio.split(':').map(Number)
  const orientation = orientationForRatio(ratio)
  let targetW, targetH
  if (orientation === 'portrait') {
    targetH = 1920
    targetW = Math.round(1920 * rw / rh)
  } else {
    targetW = 1920
    targetH = Math.round(1920 * rh / rw)
  }
  const offscreen = document.createElement('canvas')
  offscreen.width = targetW
  offscreen.height = targetH
  offscreen.getContext('2d').drawImage(
    p.img,
    p.cropRect.x,
    p.cropRect.y,
    p.cropRect.w,
    p.cropRect.h,
    0,
    0,
    targetW,
    targetH
  )
  const blob = await new Promise(resolve => offscreen.toBlob(resolve, 'image/jpeg', 0.92))
  if (!blob) return null
  const formData = new FormData()
  formData.append('file', blob, `cover_${orientation}_${ratio.replace(':', 'x')}_${Date.now()}.jpg`)
  const resp = await materialsApi.coversUpload(formData)
  if (resp.code !== 200) return null
  const d = resp.data
  const coverData = { name: d.original_filename, url: getFileUrl(d.stored_path), stored_path: d.stored_path, size: d.file_size, type: d.mime_type }
  if (typeof p.fromFrame !== 'undefined') {
    coverData._fromFrame = p.fromFrame
  }
  if (p.sourceFile) {
    let rawStoredPath = uploadedRawMap.get(p.sourceFile)
    if (rawStoredPath === undefined) {
      try {
        const rawFd = new FormData()
        rawFd.append('file', p.sourceFile, p.sourceFile.name || `cover_source_${Date.now()}.jpg`)
        const rawResp = await materialsApi.coversUpload(rawFd)
        rawStoredPath = rawResp?.code === 200 ? (rawResp.data?.stored_path || '') : ''
      } catch {
        rawStoredPath = ''
      }
      uploadedRawMap.set(p.sourceFile, rawStoredPath)
    }
    if (rawStoredPath) coverData._sourceStoredPath = rawStoredPath
  } else if (p.sourceStoredPath) {
    coverData._sourceStoredPath = p.sourceStoredPath
  }
  return coverData
}

// 用第一张已有图片补齐所有空面板（居中裁剪 = 默认裁剪）
// 直接复用已加载的 Image 实例，避免 blob:/跨域重新加载
function fillMissingPanels() {
  const source = ratioTabs.value.find((r) => panels[r]?.img)
  if (!source) return false
  for (const r of ratioTabs.value) {
    const p = panels[r]
    if (!p || p.img) continue
    p.imageSrc = panels[source].imageSrc
    p.img = panels[source].img
    p.sourceFile = panels[source].sourceFile
    p.sourceStoredPath = panels[source].sourceStoredPath
    p.fromFrame = panels[source].fromFrame
    p.dirty = true
    initPanelCropRect(r, p.img)
  }
  return true
}

async function confirmCrop() {
  // 文章「一次上传填满」模式：只需 1 张，其余尺寸自动裁剪补齐
  const missing = ratioTabs.value.filter((r) => !panels[r] || !panels[r].img)
  if (missing.length > 0) {
    if (!fillAllMode.value) {
      ElMessage.warning(`请先为 ${missing.join('、')} 尺寸选择图片`)
      switchTab(missing[0])
      return
    }
    if (!fillMissingPanels()) {
      ElMessage.warning('请先上传一张封面图片')
      return
    }
  }
  const dirtyRatios = ratioTabs.value.filter((r) => panels[r]?.dirty)
  const ratiosToSave = dirtyRatios.length > 0
    ? dirtyRatios
    : (panels[activeTab.value]?.img ? [activeTab.value] : [])
  const uploadedRawMap = new Map()
  // 逐个裁剪上传（直接使用自然像素 cropRect，跳过未改动的已有自定义封面）
  try {
    for (const r of ratiosToSave) {
      const coverData = await cropAndUploadPanel(r, uploadedRawMap)
      if (!coverData) {
        ElMessage.error(`${r} 封面保存失败`)
        return
      }
      emit('coverSaved', {
        orientation: orientationForRatio(r),
        ratio: r,
        cover: coverData,
      })
    }
    ElMessage.success(fillAllMode.value ? '封面设置成功，其余尺寸已自动裁剪填充' : '封面设置成功')
    visible.value = false
  } catch {
    ElMessage.error('封面上传失败')
  }
}

function onClosed() {
  stopPolling()
  revokeAllBlobUrls()
  frames.value = []
  videoDuration.value = 0
  extracting.value = false
  Object.keys(panels).forEach((k) => delete panels[k])
}

// ========== 弹窗新手引导（仅按需查看：标题栏「?」按钮触发） ==========
const ceTourRef = ref(null)
const startGuide = () => ceTourRef.value?.start()

// 保险：弹窗关闭时结束可能还开着的引导
watch(visible, (v) => {
  if (!v) ceTourRef.value?.stop()
})

defineExpose({ open })
</script>

<!-- Unscoped styles for Element Plus dialog overrides -->
<style lang="scss">
@use '@/styles/variables' as *;

.cover-editor-dialog {
  .el-dialog {
    background: $bg-elevated;
    border: 1px solid $border;
    border-radius: $radius-dialog;
    box-shadow: 0 25px 60px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba($overlay-rgb, 0.03);
    overflow: hidden;
  }
  .el-dialog__header {
    background: linear-gradient(180deg, rgba($overlay-rgb, 0.04), transparent);
    border-bottom: 1px solid $border;
    padding: 18px 24px;
    margin-right: 0;
    .el-dialog__title {
      color: $text-primary;
      font-size: 16px;
      font-weight: 600;
    }
    .el-dialog__headerbtn .el-dialog__close {
      color: $text-muted;
      &:hover { color: $text-primary; }
    }
  }
  .el-dialog__body {
    padding: 0;
  }
  .el-dialog__footer {
    border-top: 1px solid $border;
    padding: 14px 24px;
    background: rgba($bg-elevated-rgb, 0.04);
  }
}
</style>

<style scoped lang="scss">
@use '@/styles/variables' as *;

// 自定义 header（#header 插槽内容编译自本组件，scoped 直接命中）：
// 标题 + 引导入口，padding-right 给右上角关闭按钮留位
.ce-dialog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-right: 32px;
}

.ce-dialog-title {
  font-size: 16px;
  font-weight: 600;
  color: $text-primary;
}

.ce-guide-help {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 1px dashed rgba($overlay-rgb, 0.28);
  background: transparent;
  color: $text-muted;
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition: all 0.2s ease;

  &:hover {
    color: $brand-start;
    border-color: rgba($brand-start, 0.5);
    background: rgba($brand-start, 0.08);
  }
}

.cover-editor-body {
  display: flex;
  gap: 16px;
  padding: 16px 20px;
  max-height: 72vh;
  overflow: hidden;
}

// 左侧裁剪区：占满剩余宽度
.editor-crop {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

// 右侧侧栏：固定宽度，纵向堆叠
.editor-sidebar {
  flex-shrink: 0;
  width: 280px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba($overlay-rgb, 0.08) transparent;
  &::-webkit-scrollbar { width: 4px; }
  &::-webkit-scrollbar-thumb { background: rgba($overlay-rgb, 0.1); border-radius: 2px; }
}

.sidebar-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sidebar-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
  color: $text-secondary;
}
.sidebar-hint {
  font-size: 11px;
  font-weight: 400;
  color: $text-muted;
}

// 尺寸 tab（侧栏内，撑满宽度）
.ratio-tabs {
  display: flex;
  gap: 6px;
  padding: 3px;
  background: rgba($overlay-rgb, 0.04);
  border: 1px solid $border;
  border-radius: 9px;
}
.ratio-tab {
  flex: 1;
  padding: 7px 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: $text-muted;
  font-size: 13px;
  font-weight: 600;
  font-family: monospace;
  cursor: pointer;
  transition: all 0.18s ease;
  &:hover { color: $text-primary; }
  &.active {
    background: $gradient-brand;
    color: #fff;
    box-shadow: 0 2px 8px rgba($brand-start, 0.35);
  }
}

.crop-area {
  flex: 1;
  background: $bg-surface;
  border: 1px solid $border;
  border-radius: $radius-base;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  position: relative;
}

.crop-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  color: $text-muted;
  font-size: 13px;
  padding: 30px;

  .el-icon { opacity: 0.3; }
}

.crop-canvas-wrap {
  position: relative;
  display: inline-block;
  line-height: 0;
  cursor: crosshair;
  touch-action: none;
  user-select: none;
}

.crop-canvas {
  display: block;
  max-width: 100%;
}

.crop-selection {
  position: absolute;
  border: 2px solid $brand-start;
  box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.55);
  cursor: move;
  box-sizing: border-box;
  touch-action: none;
}

.crop-grid-lines {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    linear-gradient(to right, rgba(255, 255, 255, 0.22) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(255, 255, 255, 0.22) 1px, transparent 1px);
  background-size: 33.333% 33.333%;
}

.crop-handle {
  position: absolute;
  width: 12px;
  height: 12px;
  border-radius: 3px;
  background: #fff;
  border: 2px solid $brand-start;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
  z-index: 2;
  touch-action: none;

  &.handle-nw { top: -6px; left: -6px; cursor: nwse-resize; }
  &.handle-ne { top: -6px; right: -6px; cursor: nesw-resize; }
  &.handle-sw { bottom: -6px; left: -6px; cursor: nesw-resize; }
  &.handle-se { bottom: -6px; right: -6px; cursor: nwse-resize; }
}

.crop-zoom-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.crop-zoom-slider {
  padding: 0 4px;
}

.reset-crop-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 6px 10px;
  border-radius: 7px;
  border: 1px solid $border;
  background: rgba($overlay-rgb, 0.04);
  color: $text-secondary;
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  transition: all 0.15s ease;

  &:hover {
    border-color: $brand-start;
    color: $brand-start;
    background: rgba($brand-start, 0.08);
  }
}

.crop-ratio-badge {
  position: absolute;
  top: 6px;
  left: 6px;
  padding: 2px 6px;
  background: rgba(0, 0, 0, 0.6);
  border-radius: 3px;
  font-size: 10px;
  color: rgba(255, 255, 255, 0.85);
  pointer-events: none;
  font-family: monospace;
}

.crop-hint {
  text-align: center;
  font-size: 11px;
  color: $text-muted;
  line-height: 1.4;
  flex-shrink: 0;
}

.editor-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 9px 14px;
  border-radius: 8px;
  border: 1px solid $border;
  background: rgba($overlay-rgb, 0.04);
  color: $text-secondary;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s ease;

  &:hover {
    border-color: $border-active;
    color: $text-primary;
    background: rgba($overlay-rgb, 0.08);
  }
}

.action-upload {
  &:hover {
    color: $brand-start;
    border-color: rgba($brand-start, 0.4);
    background: rgba($brand-start, 0.08);
  }
}

.action-material {
  &:hover {
    color: $brand-start;
    border-color: rgba($brand-start, 0.4);
    background: rgba($brand-start, 0.08);
  }
}

// ===== Footer =====
.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;

  :deep(.el-button--primary) {
    background: $gradient-brand;
    border: none;
    &:hover { opacity: 0.9; }
  }
}
</style>

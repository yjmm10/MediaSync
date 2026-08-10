/**
 * 统一的悬浮同步按钮 (FAB)
 */

/** 主题主色（对齐 docs/ui-style-guide.md --primary / --primary-strong） */
const PRIMARY = '#16a34a'
const PRIMARY_STRONG = '#15803d'

const PULSE_KEYFRAMES = `
  @keyframes wcs-pulse {
    0%, 100% { box-shadow: 0 4px 12px rgba(22,163,74,0.35); }
    50% { box-shadow: 0 4px 20px rgba(22,163,74,0.6), 0 0 0 8px rgba(22,163,74,0.1); }
  }
`

export interface FabOptions {
  onClick: () => void
  /** 按钮 bottom 偏移，默认 88px */
  bottom?: string
}

/**
 * 创建悬浮同步按钮，带 pulse 动画 + tooltip
 */
export function createSyncFab(options: FabOptions): HTMLElement {
  const { onClick, bottom = '88px' } = options

  const btn = document.createElement('div')
  btn.id = 'mediasync-fab'
  btn.title = '同步文章'
  btn.style.cssText = `
    position: fixed !important;
    right: 24px !important;
    bottom: ${bottom} !important;
    width: 40px !important;
    height: 40px !important;
    padding: 0 !important;
    border-radius: 20px !important;
    background: linear-gradient(135deg, ${PRIMARY} 0%, ${PRIMARY_STRONG} 100%) !important;
    box-shadow: 0 4px 12px rgba(22, 163, 74, 0.35) !important;
    cursor: pointer !important;
    z-index: 2147483646 !important;
    display: flex !important;
    align-items: center !important;
    justify-content: center !important;
    transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), box-shadow 0.25s !important;
    user-select: none !important;
    color: white !important;
    font-size: 16px !important;
    font-weight: 600 !important;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
    border: none !important;
  `
  btn.innerHTML = `
    <span style="color:white;font-size:16px;font-weight:600;line-height:1;letter-spacing:0;">M</span>
  `

  // pulse 动画样式
  const style = document.createElement('style')
  style.textContent = PULSE_KEYFRAMES
  document.head.appendChild(style)
  btn.style.animation = 'wcs-pulse 1.2s ease-in-out 3'

  // tooltip
  const tooltip = document.createElement('div')
  tooltip.textContent = '点击同步文章到多平台'
  tooltip.style.cssText = `
    position: absolute !important;
    right: 100% !important;
    top: 50% !important;
    transform: translateY(-50%) !important;
    margin-right: 10px !important;
    padding: 6px 12px !important;
    background: rgba(0,0,0,0.75) !important;
    color: white !important;
    font-size: 12px !important;
    border-radius: 6px !important;
    white-space: nowrap !important;
    pointer-events: none !important;
    opacity: 0 !important;
    transition: opacity 0.2s !important;
  `
  btn.appendChild(tooltip)

  btn.addEventListener('mouseenter', () => {
    btn.style.transform = 'scale(1.05)'
    btn.style.boxShadow = '0 6px 20px rgba(22, 163, 74, 0.45)'
    tooltip.style.opacity = '1'
  })
  btn.addEventListener('mouseleave', () => {
    btn.style.transform = 'scale(1)'
    btn.style.boxShadow = '0 4px 12px rgba(22, 163, 74, 0.35)'
    tooltip.style.opacity = '0'
  })
  btn.addEventListener('click', onClick)

  return btn
}

/**
 * 首页与画布共用的 Agent 输入工具图标（加号 / 选择模型 / Skill / 生成模式·自动 / 手动 / 对勾）。
 * 16 视框，加号和立方体是实心块面，其余是 1.3 描边（path 上自带 fill="none" stroke，外层照旧 fill="currentColor" 包）。
 * canvas.ts 的 AGT_B 是同一份（模板串里引不了模块，两处要一起改）。
 */
export const AGENT_COMPOSER_ICONS = {
  plus: '<path d="M7.4 2.2h1.2v5.2h5.2v1.2H8.6v5.2H7.4V8.6H2.2V7.4h5.2z"/>',
  cube: '<path d="M8 1.6l5.6 3.1L8 7.8 2.4 4.7z"/><path d="M2 5.7l5.4 3v6.1L2 11.8z"/><path d="M14 5.7v6.1l-5.4 3V8.7z"/>',
  skill: '<path d="M9.6 2.4H4.2a1.4 1.4 0 0 0-1.4 1.4v8.6a1.4 1.4 0 0 0 1.4 1.4h7.6a1.4 1.4 0 0 0 1.4-1.4V8M2.8 11h10.4M5.6 5.4h3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M12.6 1.2l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z"/>',
  auto: '<path d="M13 8a5 5 0 1 1-1.5-3.6M13.2 2.6v2.6h-2.6M5.8 8.2l1.6 1.6 3-3.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',
  hand: '<path d="M5 8.4V4a1 1 0 0 1 2 0v3.4M7 7.2V3a1 1 0 0 1 2 0v4.2M9 7.2V3.6a1 1 0 0 1 2 0v4M11 7.6V5.6a1 1 0 0 1 2 0v3.6a4.8 4.8 0 0 1-4.8 4.8h-.6a4.4 4.4 0 0 1-3.3-1.5L2.5 10a1 1 0 0 1 1.5-1.3L5 9.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',
  check: '<path d="M3 8.4l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',
}

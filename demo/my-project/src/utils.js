// 工具函数（无敏感信息）
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

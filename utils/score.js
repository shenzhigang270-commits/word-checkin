/**
 * score.js — 跟读评分（纯函数，可单测）
 * 规则：识别文本归一化后与目标词比较；完全一致 100 分，否则按编辑距离折算
 * 说明：这是「单词级」判定（读成别的词会低分），不是音素级发音评测
 */
function normalize(text) {
  return String(text == null ? '' : text)
    .toLowerCase()
    .replace(/[^a-z']/g, '') // 只保留字母与撇号（don't）
}

/** 编辑距离 */
function distance(a, b) {
  const m = a.length
  const n = b.length
  if (!m) return n
  if (!n) return m
  let prev = new Array(n + 1)
  for (let j = 0; j <= n; j++) prev[j] = j
  for (let i = 1; i <= m; i++) {
    const cur = [i]
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
    }
    prev = cur
  }
  return prev[n]
}

/**
 * 相似度 0–100
 * - 完全一致 → 100
 * - 目标词被完整包含（如识别出 "a ability"）→ 90
 * - 其余按 1 - 距离/较长串长度 折算
 */
function similarity(target, said) {
  const t = normalize(target)
  const s = normalize(said)
  if (!t || !s) return 0
  if (t === s) return 100
  if (s.indexOf(t) !== -1) return 90
  const d = distance(t, s)
  const len = Math.max(t.length, s.length)
  return Math.max(0, Math.round((1 - d / len) * 100))
}

/** 是否通过（默认 85 分） */
function passed(score, passline) {
  const line = Math.min(100, Math.max(0, Math.round(Number(passline) || 85)))
  return Number(score) >= line
}

module.exports = { normalize, distance, similarity, passed }

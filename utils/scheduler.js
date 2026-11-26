/**
 * scheduler.js — 遗忘曲线调度（纯函数，无副作用，可单测/可复用）
 * 设计依据：docs/设计说明书.md §4
 *
 * 间隔序列：1 → 2 → 4 → 7 → 15 → 30 天（stage 1–6）
 * 出错：降回 stage 1（清除 mastered），明日重见
 * 掌握：stage 6 且当次全对 → mastered
 *
 * 关键语义：「已开始学习」= 有进度记录且 stage ≥ 1
 * （仅星标/仅错题记录不算已学，避免单词被永久跳过 —— 见 review #1/#11）
 */
const INTERVALS = [1, 2, 4, 7, 15, 30]
const TAIL_DAYS = 30 // 收尾复习期（预估用）

/** 是否已开始学习（stage≥1；仅星标等辅助记录不算） */
function isLearned(state) {
  return !!state && state.stage >= 1
}

/** YYYY-MM-DD（本地时区，字符串比较安全） */
function todayStr(offsetDays = 0) {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** 该词今天是否到期（stage≥1 且 next≤today） */
function isDue(state, today) {
  if (!state || state.mastered) return false
  return state.stage >= 1 && state.next <= today
}

/** 取到期复习词（按到期日升序，截断到 limit） */
function pickDue(words, progress, today, limit) {
  const due = []
  for (const w of words) {
    const st = progress.words[w.id]
    if (isDue(st, today)) due.push({ word: w, next: st.next })
  }
  due.sort((a, b) => (a.next < b.next ? -1 : 1))
  return due.slice(0, limit).map((x) => x.word)
}

/** 取新词（从游标推进，跳过已开始学习的词；仅星标的词不会被跳过） */
function pickFresh(book, progress, count) {
  const out = []
  let i = progress.cursor
  while (out.length < count && i < book.words.length) {
    const w = book.words[i]
    if (!isLearned(progress.words[w.id])) out.push(w)
    i++
  }
  return out
}

/** 2:1 混排（复习:新词 穿插；不足时依次补齐） */
function interleave(review, fresh, ratio = 2) {
  const out = []
  let ri = 0
  let fi = 0
  while (ri < review.length || fi < fresh.length) {
    for (let k = 0; k < ratio && ri < review.length; k++) out.push({ word: review[ri++], isReview: true })
    if (fi < fresh.length) out.push({ word: fresh[fi++], isReview: false })
  }
  return out
}

/**
 * 构建当日学习队列
 * @returns {{queue: Array<{word, isReview}>, freshCount, reviewCount}}
 */
function buildDailyQueue(book, progress, settings, today = todayStr()) {
  const review = pickDue(book.words, progress, today, settings.reviewMax)
  const fresh = pickFresh(book, progress, settings.dailyNew)
  const queue = settings.reviewFirst
    ? [...review.map((w) => ({ word: w, isReview: true })), ...fresh.map((w) => ({ word: w, isReview: false }))]
    : interleave(review, fresh)
  return { queue, freshCount: fresh.length, reviewCount: review.length }
}

/**
 * 应用当次学习结果（返回新 progress 对象，不修改入参）
 * @param {Object} results { [wordId]: {errors: Number} } — errors 非法值将被忽略（review #15）
 */
function applyResults(progress, results, today = todayStr()) {
  const next = { bookId: progress.bookId, cursor: progress.cursor, words: { ...progress.words } }
  for (const id in results) {
    const r = results[id]
    if (!r || typeof r !== 'object') continue // null/非对象（"null".errors 会误判为 0 分）
    const errors = Number(r.errors)
    if (!Number.isInteger(errors) || errors < 0) continue
    const prev = next.words[id] || { stage: 0, wrong: 0 }
    if (errors > 0) {
      // 出错：降级 1，明日重见；显式清除掌握标记（review #8）
      next.words[id] = {
        ...prev,
        stage: 1,
        next: addDays(today, INTERVALS[0]),
        wrong: (prev.wrong || 0) + 1,
        mastered: false
      }
    } else {
      const stage = Math.min((prev.stage || 0) + 1, INTERVALS.length)
      next.words[id] = {
        ...prev,
        stage,
        next: addDays(today, INTERVALS[stage - 1]),
        mastered: stage >= INTERVALS.length // 6 级全对 → 掌握
      }
    }
  }
  return next
}

/**
 * 推进新词游标到第一个「未开始学习」的词（review #11：不再只看本次 learnedIds）
 * 仅星标（stage=0）的词被视为未学，游标停在其前
 */
function advanceCursor(progress, book) {
  let cursor = progress.cursor
  while (cursor < book.words.length && isLearned(progress.words[book.words[cursor].id])) cursor++
  return { ...progress, cursor }
}

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(y, m - 1, d + n)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

/** 预计完成天数 = ceil(总量/每日新词) + 收尾期；dailyNew 非法值按 1 兜底（review #13） */
function estimateDays(totalWords, dailyNew) {
  const n = Math.max(1, Math.round(Number(dailyNew) || 1))
  return Math.ceil(totalWords / n) + TAIL_DAYS
}

/** 连续打卡天数（dailyLog 的 key 为 YYYY-MM-DD） */
function streak(dailyLog, today = todayStr()) {
  let n = 0
  let day = dailyLog[today] ? today : addDays(today, -1) // 今天还没打则从昨天数
  while (dailyLog[day]) {
    n++
    day = addDays(day, -1)
  }
  return n
}

module.exports = {
  INTERVALS,
  todayStr,
  addDays,
  isLearned,
  isDue,
  pickDue,
  pickFresh,
  interleave,
  buildDailyQueue,
  applyResults,
  advanceCursor,
  estimateDays,
  streak
}

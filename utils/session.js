/**
 * session.js — 学习会话快照（中断恢复，纯函数可单测）
 * 只存"结构 + 已得错误"，不落正确率；进度仍在三轮结束后统一结算
 * 有效条件：同版本 + 同词库 + 同一天（跨天自动作废，避免旧任务污染新任务）
 */
const scheduler = require('./scheduler')

const VERSION = 1
const GROUP_SIZE = 5

/** 生成快照（queue 只存 id + isReview，词对象由词库还原） */
function build(s) {
  return {
    v: VERSION,
    bookId: s.bookId,
    date: s.date || scheduler.todayStr(),
    round: s.round,
    idx: s.idx,
    groupIdx: s.groupIdx || 0,
    results: s.results || {},
    queue: s.queue || [],
    elapsed: s.elapsed || 0
  }
}

/** 快照是否可用于当前词库/日期 */
function isValid(snapshot, bookId, today = scheduler.todayStr()) {
  return (
    !!snapshot &&
    snapshot.v === VERSION &&
    snapshot.bookId === bookId &&
    snapshot.date === today &&
    Array.isArray(snapshot.queue) &&
    snapshot.queue.length > 0
  )
}

/**
 * 还原会话：词 id → 词对象；丢失的词自动剔除；越界索引夹紧
 * @returns {null | {queue, round, idx, groupIdx, groups, results, elapsed}}
 */
function restore(snapshot, words) {
  const byId = {}
  for (const w of words) byId[w.id] = w

  const queue = []
  for (const e of snapshot.queue || []) {
    const w = e && byId[e.id]
    if (w) queue.push({ word: w, isReview: !!e.isReview })
  }
  if (!queue.length) return null

  const total = queue.length
  const round = Math.min(3, Math.max(1, Number(snapshot.round) || 1))
  const idx = Math.min(Math.max(0, Number(snapshot.idx) || 0), total - 1)

  let groups = []
  let groupIdx = 0
  if (round === 3) {
    const list = queue.map((x) => x.word)
    for (let i = 0; i < list.length; i += GROUP_SIZE) groups.push(list.slice(i, i + GROUP_SIZE))
    groupIdx = Math.min(Math.max(0, Number(snapshot.groupIdx) || 0), groups.length - 1)
  }

  return {
    queue,
    round,
    idx,
    groupIdx,
    groups,
    results: snapshot.results || {},
    elapsed: Number(snapshot.elapsed) || 0
  }
}

module.exports = { VERSION, GROUP_SIZE, build, isValid, restore }

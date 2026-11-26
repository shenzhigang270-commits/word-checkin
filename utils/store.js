/**
 * store.js — 数据存储单一出口（页面/组件禁止直接调 wx.setStorageSync）
 * V1 = 本地 Storage；V2 接 CloudBase 时仅需替换本模块内部实现（接口不变）
 * 设计依据：docs/设计说明书.md §7.2 / §10.2
 *
 * 词库插件化：BOOKS 注册表新增数据文件即完成接入，页面代码零改动
 */
const scheduler = require('./scheduler')

// ---------- 词库注册表（插件化扩展点） ----------
const BOOKS = {
  PRIMARY: require('../data/words-primary'),
  JUNIOR: require('../data/words-junior'),
  SENIOR: require('../data/words-senior'),
  KET: require('../data/words-ket'),
  PET: require('../data/words-pet')
  // FCE: require('../data/words-fce')    // 未来扩展：新增数据文件后登记即可
}

const KEYS = {
  SETTINGS: 'wc_settings',
  PROGRESS: 'wc_progress',
  DAILY: 'wc_daily',
  SESSION: 'wc_session'
}

const DEFAULT_SETTINGS = {
  bookId: 'KET',
  dailyNew: 10,      // 已确认默认值
  reviewMax: 30,
  reviewFirst: false, // 已确认：2:1 混排（false = 混排；true = 先复习后新词）
  autoPlay: true,
  readPass: 85       // 跟读评测通过分数线（60–100）
}

const DEFAULT_PROGRESS = {
  cursor: 0,
  words: {} // { [wordId]: {stage, next, wrong, mastered, starred} }
}

// ---------- 初始化 ----------
function init() {
  if (!wx.getStorageSync(KEYS.SETTINGS)) wx.setStorageSync(KEYS.SETTINGS, DEFAULT_SETTINGS)
  migrateProgress()
  pruneProgress()
}

/** 旧版单册进度 → 按词库嵌套结构迁移（一次性）。bookId 兜底顺序：记录值 > 当前设置 > KET（review #10） */
function legacyBookId(raw) {
  return (raw && raw.bookId) || getSettings().bookId || 'KET'
}
function migrateProgress() {
  const raw = wx.getStorageSync(KEYS.PROGRESS)
  if (raw && typeof raw.cursor === 'number' && raw.words) {
    const id = legacyBookId(raw)
    const legacy = { ...raw, bookId: id }
    wx.setStorageSync(KEYS.PROGRESS, { [id]: legacy })
  }
}

/**
 * 词书 id 体系迁移（2026.11-v3 单一 lexicon 重构，一次性清理）：
 * 旧 id 按「册前缀+序号」生成（w00001 / p00123 / s120186），词书按年级重排后全部失效，
 * 无法反查出词，直接丢弃孤儿记录。V1 未上线，无真实用户数据需保留。
 * 注意：id 已是内容标识（w:word），但 cursor 仍是位置索引 —— 词序重排后旧 cursor 数值
 * 会永久跳过前面未学的词，故清理孤儿后必须按「第一个未学词」重算 cursor（P1 修复）。
 */
function pruneProgress() {
  const all = getProgressAll()
  let dirty = false
  for (const bookId of Object.keys(all)) {
    const p = all[bookId]
    if (!p || typeof p !== 'object') {
      delete all[bookId] // 非法结构（非对象）才是垃圾数据
      dirty = true
      continue
    }
    const book = BOOKS[bookId]
    if (!book) continue // 暂未注册的词书保留进度（插件化下线/漏注册不误删）
    const valid = new Set(book.words.map((w) => w.id))
    for (const id of Object.keys(p.words || {})) {
      if (!valid.has(id)) {
        delete p.words[id]
        dirty = true
      }
    }
    // cursor 重算：非法值（负数/NaN/非整数）与词序重排错位统一收敛到第一个未学词
    // 仅星标/仅错题记录（stage=0）不算已学，沿用 scheduler.isLearned 语义（review #1）
    let cursor = 0
    while (cursor < book.words.length && scheduler.isLearned(p.words[book.words[cursor].id])) cursor++
    if (p.cursor !== cursor) {
      p.cursor = cursor
      dirty = true
    }
  }
  if (dirty) wx.setStorageSync(KEYS.PROGRESS, all)
}

// ---------- 设置 ----------
function getSettings() {
  return { ...DEFAULT_SETTINGS, ...wx.getStorageSync(KEYS.SETTINGS) }
}
function saveSettings(patch) {
  const next = { ...getSettings(), ...patch }
  // 范围校验：不依赖设置页控件限制（review #13）
  next.dailyNew = Math.min(100, Math.max(1, Math.round(Number(next.dailyNew) || 1)))
  next.reviewMax = Math.min(200, Math.max(0, Math.round(Number(next.reviewMax) || 0)))
  next.readPass = Math.min(100, Math.max(60, Math.round(Number(next.readPass) || 85)))
  wx.setStorageSync(KEYS.SETTINGS, next)
  return next
}

// ---------- 学习进度（每本词库独立隔离） ----------
function getProgressAll() {
  const all = wx.getStorageSync(KEYS.PROGRESS)
  // 兼容未迁移的旧结构
  if (all && typeof all.cursor === 'number') return { [legacyBookId(all)]: { ...all, bookId: legacyBookId(all) } }
  return all || {}
}
function getProgress() {
  const bookId = getSettings().bookId
  const all = getProgressAll()
  return all[bookId] || { bookId, ...DEFAULT_PROGRESS }
}
function saveProgress(progress) {
  const all = getProgressAll()
  all[progress.bookId] = progress
  wx.setStorageSync(KEYS.PROGRESS, all)
}

/** 获取当前词库对象（含 words 数组与元信息） */
function getBook(bookId) {
  return BOOKS[bookId || getSettings().bookId] || BOOKS.KET
}

/** 所有已注册词库（设置页渲染用） */
function listBooks() {
  return Object.values(BOOKS).map(({ bookId, name, version, words }) => ({
    bookId,
    name,
    version,
    total: words.length
  }))
}

// ---------- 每日打卡日志 ----------
function getDaily() {
  return wx.getStorageSync(KEYS.DAILY) || {}
}
/**
 * 增量累加当日数据（review #9：多次学习同一天不再互相覆盖）
 * @param {Object} patch {new, review, minutes, correctCount, totalCount}
 *   — 计数值累加；accuracy 由 correctCount/totalCount 派生，不直接写
 */
function logDaily(patch) {
  const all = getDaily()
  const today = scheduler.todayStr()
  const cur = all[today] || { new: 0, review: 0, minutes: 0, correctCount: 0, totalCount: 0 }
  const next = { ...cur }
  for (const key of ['new', 'review', 'minutes', 'correctCount', 'totalCount']) {
    const v = Number(patch && patch[key])
    if (Number.isFinite(v) && v > 0) next[key] = (next[key] || 0) + v
  }
  if (next.totalCount > 0) {
    next.accuracy = Math.round(((next.correctCount || 0) / next.totalCount) * 100)
  }
  all[today] = next
  wx.setStorageSync(KEYS.DAILY, all)
  return next
}

// ---------- 生词本（星标） ----------
function toggleStar(wordId) {
  const p = getProgress()
  const st = p.words[wordId] || { stage: 0, wrong: 0 }
  p.words[wordId] = { ...st, starred: !st.starred }
  saveProgress(p)
  return p.words[wordId].starred
}
function getStarred() {
  const p = getProgress()
  const book = getBook()
  return book.words.filter((w) => p.words[w.id] && p.words[w.id].starred)
}

// ---------- 错题本 ----------
/** 做错过的词（wrong > 0），按错误次数降序 */
function getWrongList() {
  const p = getProgress()
  const book = getBook()
  return book.words
    .filter((w) => p.words[w.id] && (p.words[w.id].wrong || 0) > 0)
    .sort((a, b) => p.words[b.id].wrong - p.words[a.id].wrong)
}
/** 重刷拼对 → 清除错题标记（复习计划 stage/next 保持不变） */
function clearWrong(wordId) {
  const p = getProgress()
  const st = p.words[wordId]
  if (st && st.wrong) {
    p.words[wordId] = { ...st, wrong: 0 }
    saveProgress(p)
  }
}

// ---------- 学习会话（中断恢复） ----------
/** 保存会话快照（覆盖写） */
function saveSession(snapshot) {
  wx.setStorageSync(KEYS.SESSION, snapshot)
}
/** 读取会话快照（无则 null） */
function getSession() {
  return wx.getStorageSync(KEYS.SESSION) || null
}
/** 清除会话快照（结算完成/恢复失败时） */
function clearSession() {
  wx.setStorageSync(KEYS.SESSION, '')
}

// ---------- 统计 ----------
function getStats() {
  const p = getProgress()
  const book = getBook()
  const total = book.words.length
  let learned = 0
  let mastered = 0
  let reviewing = 0
  for (const w of book.words) {
    const st = p.words[w.id]
    // 仅星标/仅错题记录（stage=0）不算已学（review #1，与调度器同一语义）
    if (!scheduler.isLearned(st)) continue
    learned++
    if (st.mastered) mastered++
    else reviewing++
  }
  const daily = getDaily()
  return {
    total,
    learned,
    mastered,
    reviewing,
    notLearned: total - learned,
    checkinDays: Object.keys(daily).length,
    streak: scheduler.streak(daily)
  }
}

module.exports = {
  init,
  getSettings,
  saveSettings,
  getProgress,
  saveProgress,
  getBook,
  listBooks,
  getDaily,
  logDaily,
  toggleStar,
  getStarred,
  getWrongList,
  clearWrong,
  saveSession,
  getSession,
  clearSession,
  getStats
}

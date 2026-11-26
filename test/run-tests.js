/**
 * run-tests.js — 自测脚本（node 直接运行，无小程序环境依赖）
 * 覆盖：scheduler 遗忘曲线算法 / store 多词库隔离与迁移 / 队列构建 / 结算流程
 * 运行：node test/run-tests.js
 */
let passed = 0
let failed = 0
function ok(cond, name, extra) {
  if (cond) {
    passed++
    console.log('  ✓', name)
  } else {
    failed++
    console.log('  ✗', name, extra !== undefined ? JSON.stringify(extra) : '')
  }
}

console.log('\n========== scheduler（遗忘曲线纯函数） ==========')
const s = require('../utils/scheduler')

// --- 日期工具 ---
ok(s.addDays('2026-11-25', 1) === '2026-11-26', 'addDays +1')
ok(s.addDays('2026-11-30', 1) === '2026-12-01', 'addDays 跨月')
ok(s.addDays('2026-02-28', 1) === '2026-03-01', 'addDays 平年 2 月尾')
ok(s.addDays('2024-02-28', 1) === '2024-02-29', 'addDays 闰年 2 月')
ok(s.addDays('2026-11-25', -1) === '2026-11-24', 'addDays -1')
ok(/^\d{4}-\d{2}-\d{2}$/.test(s.todayStr()), 'todayStr 格式')

// --- isDue ---
ok(s.isDue({ stage: 1, next: '2026-11-24' }, '2026-11-25') === true, 'isDue：昨天到期 → true')
ok(s.isDue({ stage: 1, next: '2026-11-25' }, '2026-11-25') === true, 'isDue：今天到期 → true')
ok(s.isDue({ stage: 1, next: '2026-11-26' }, '2026-11-25') === false, 'isDue：明天到期 → false')
ok(s.isDue({ stage: 0 }, '2026-11-25') === false, 'isDue：新词不算复习')
ok(s.isDue({ stage: 6, mastered: true, next: '2026-11-20' }, '2026-11-25') === false, 'isDue：已掌握跳过')
ok(s.isDue(null, '2026-11-25') === false, 'isDue：无状态不崩')

// --- buildDailyQueue ---
const book = {
  words: Array.from({ length: 30 }, (_, i) => ({ id: 'w' + i, word: 'word' + i, syllables: ['w'], phrases: [] }))
}
const settings = { dailyNew: 5, reviewMax: 10, reviewFirst: false }
const baseProgress = {
  bookId: 'KET',
  cursor: 0,
  words: {
    w0: { stage: 1, next: '2026-11-24' }, // 昨天到期
    w1: { stage: 2, next: '2026-11-25' }, // 今天到期
    w2: { stage: 3, next: '2026-11-27' }  // 未到期，不进队
  }
}
const built = s.buildDailyQueue(book, baseProgress, settings, '2026-11-25')
ok(built.freshCount === 5, '新词取 5 个（跳过已有进度的 w0-w2）', built.freshCount)
ok(built.reviewCount === 2, '到期复习 2 个（w2 未到期不算）', built.reviewCount)
ok(built.queue.length === 7, '队列总长 7', built.queue.length)
ok(built.queue[0].isReview && built.queue[1].isReview && !built.queue[2].isReview, '2:1 混排：复习×2 → 新词×1')
ok(!built.queue.some((x) => x.word.id === 'w2'), '未到期词不入队')
const freshIds = built.queue.filter((x) => !x.isReview).map((x) => x.word.id)
ok(JSON.stringify(freshIds) === '["w3","w4","w5","w6","w7"]', '新词游标推进正确', freshIds)

// reviewFirst 模式
const built2 = s.buildDailyQueue(book, baseProgress, { ...settings, reviewFirst: true }, '2026-11-25')
ok(built2.queue[0].isReview && built2.queue[2].isReview === false, '先复习模式：复习在前')

// 复习上限截断（按最早到期排序）
const manyDue = { bookId: 'KET', cursor: 0, words: {} }
book.words.forEach((w, i) => {
  if (i < 10) manyDue.words[w.id] = { stage: 1, next: '2026-11-' + (10 + i) } // 越小越早到期
})
const built3 = s.buildDailyQueue(book, manyDue, { dailyNew: 0, reviewMax: 3, reviewFirst: true }, '2026-11-25')
ok(built3.reviewCount === 3, '复习上限截断到 3', built3.reviewCount)
ok(built3.queue[0].word.id === 'w0' && built3.queue[1].word.id === 'w1' && built3.queue[2].word.id === 'w2', '按到期日升序')

// --- applyResults（stage 状态机） ---
const today = '2026-11-25'
let p1 = s.applyResults(baseProgress, { w3: { errors: 0 }, w0: { errors: 0 } }, today)
ok(p1.words.w3.stage === 1 && p1.words.w3.next === '2026-11-26', '新词全对 → stage1 / +1天')
ok(p1.words.w0.stage === 2 && p1.words.w0.next === '2026-11-27', '复习全对 → stage2 / +2天')
ok(p1.words.w1.next === '2026-11-25', '未参与结算的词不受影响')
ok(p1.cursor === 0, 'applyResults 不动游标（由 advanceCursor 负责）')

let p2 = s.applyResults(p1, { w3: { errors: 2 } }, today)
ok(p2.words.w3.stage === 1 && p2.words.w3.next === '2026-11-26', '出错 → 降回 stage1 / 明日重见')
ok(p2.words.w3.wrong === 1, '错误计数累计')

// 间隔序列逐步验证 1/2/4/7/15/30
let pv = { bookId: 'KET', cursor: 0, words: { wX: { stage: 0 } } }
const expectNext = ['2026-11-26', '2026-11-27', '2026-11-29', '2026-12-02', '2026-12-10', '2026-12-25']
for (let i = 0; i < 6; i++) {
  pv = s.applyResults(pv, { wX: { errors: 0 } }, today)
  ok(pv.words.wX.stage === i + 1 && pv.words.wX.next === expectNext[i], `第${i + 1}次全对 → stage${i + 1} / ${expectNext[i]}`)
}
ok(pv.words.wX.mastered === true, 'stage6 全对 → 已掌握')

// 已掌握词出错 → mastered 清除（review #8）
const pMastered = { bookId: 'KET', cursor: 0, words: { mA: { stage: 6, mastered: true } } }
const pErr = s.applyResults(pMastered, { mA: { errors: 1 } }, today)
ok(pErr.words.mA.mastered === false && pErr.words.mA.stage === 1, '已掌握词出错 → 降级且清除 mastered')

// 非法 errors 输入被忽略（review #15）
const pBad = s.applyResults(baseProgress, { w3: { errors: 'x' }, w4: { errors: -1 }, w5: null }, today)
ok(!pBad.words.w3 && !pBad.words.w4 && !pBad.words.w5, '非法 errors 输入被忽略')

// --- advanceCursor（新签名：只依赖 progress + book） ---
const cursorBook = { words: Array.from({ length: 5 }, (_, i) => ({ id: 'c' + i })) }
ok(s.advanceCursor({ bookId: 'KET', cursor: 0, words: {} }, cursorBook).cursor === 0, 'advanceCursor：无进度停在原位')
let pc = s.advanceCursor({ bookId: 'KET', cursor: 0, words: { c0: { stage: 1 }, c1: { stage: 2 } } }, cursorBook)
ok(pc.cursor === 2, 'advanceCursor：跳过连续已学词')
ok(s.advanceCursor(pc, cursorBook).cursor === 2, 'advanceCursor：幂等')

// 星标-only（stage 0）不算已学 → 游标停在其前，且 pickFresh 不会漏掉（review #1/#11）
const starBook = { words: [{ id: 's0' }, { id: 's1' }, { id: 's2' }] }
const starProgress = { bookId: 'KET', cursor: 0, words: { s0: { stage: 0, starred: true } } }
ok(s.advanceCursor(starProgress, starBook).cursor === 0, '星标未学词不被游标跳过')
const starFresh = s.pickFresh(starBook, starProgress, 3)
ok(starFresh.length === 3 && starFresh[0].id === 's0', 'pickFresh 收录星标未学词')

// --- estimateDays / streak ---
ok(s.estimateDays(100, 10) === 40, '预估 = ceil(总量/每日新词) + 30')
ok(s.estimateDays(101, 10) === 41, '非整除向上取整')
ok(s.estimateDays(100, 0) === 130, 'dailyNew=0 兜底为 1（review #13）')
ok(s.streak({ '2026-11-23': {}, '2026-11-24': {}, '2026-11-25': {} }, '2026-11-25') === 3, '连续 3 天')
ok(s.streak({ '2026-11-24': {} }, '2026-11-25') === 1, '今天未打从昨天数')
ok(s.streak({}, '2026-11-25') === 0, '空记录 → 0')
ok(s.streak({ '2026-11-23': {}, '2026-11-25': {} }, '2026-11-25') === 1, '中间断档只算尾段')

console.log('\n========== store（多词库隔离 / 迁移 / mock wx） ==========')
const storage = {}
global.wx = {
  getStorageSync: (k) => (k in storage ? storage[k] : ''),
  setStorageSync: (k, v) => {
    storage[k] = v
  }
}
delete require.cache[require.resolve('../utils/store')]
const store = require('../utils/store')

// init 默认设置
storage['wc_settings'] = ''
storage['wc_progress'] = ''
store.init()
ok(storage['wc_settings'] && storage['wc_settings'].dailyNew === 10, 'init 写入默认设置（每日10新词）')
ok(!storage['wc_progress'], 'init 不预写空进度')

// 旧版单册进度迁移（id 体系已换 w:word，用合法 id 验证迁移语义不变）
// 注：fixture 必须取真实属于 KET 的词（ability 已按官方词表摘除 KET，会被 prune 清理）
storage['wc_progress'] = { bookId: 'KET', cursor: 5, words: { 'w:apple': { stage: 2, next: '2026-11-27' } } }
store.init()
ok(storage['wc_progress'].KET, '旧单册结构 → 按词库嵌套迁移')
ok(store.getProgress().words['w:apple'].stage === 2, '迁移后词条记录可读')
ok(store.getProgress().cursor === 1, 'cursor 重算 → 指向第一个未学词（词序已按 level 重排）')

// 旧序号 id（w00001）在 lexicon 重构后失效 → init 的 prune 清理孤儿，cursor 重算归位
storage['wc_progress'] = { KET: { bookId: 'KET', cursor: 5, words: { w00001: { stage: 2, next: '2026-11-27' } } } }
store.init()
ok(store.getProgress().words.w00001 === undefined, '孤儿 id 进度被 prune 清理')
ok(store.getProgress().cursor === 0, '孤儿清空后 cursor 重算归位')

// [P1 回归] 词序重排后 cursor 重算：学完前 2 词，旧 cursor 指错位/越界 → init 收敛到第一个未学词
storage['wc_progress'] = { KET: { bookId: 'KET', cursor: 999, words: {
  'w:apple': { stage: 1, next: '2026-11-26' },
  'w:banana': { stage: 2, next: '2026-11-27' }
} } }
store.init()
ok(store.getProgress().cursor === 2, 'cursor 重算 → KET words[2]（apple/banana 已学，bee 未学）')

// [P2 回归] 非法 cursor（负数/NaN/非整数/超界）→ 重算兜底不崩（pickFresh 不再读到 undefined）
for (const badCursor of [-1, NaN, 1.5, 999999]) {
  storage['wc_progress'] = { KET: { bookId: 'KET', cursor: badCursor, words: { 'w:apple': { stage: 1, next: '2026-11-26' } } } }
  store.init()
  ok(store.getProgress().cursor === 1, `非法 cursor ${badCursor} → 安全收敛到 1`)
}

// [P2 回归] 混合有效/无效 id：孤儿清除、合法保留；未注册词书整册保留（防插件化下线误删）
storage['wc_progress'] = {
  KET: { bookId: 'KET', cursor: 3, words: {
    'w:answer': { stage: 2, next: '2026-11-27' },
    'w:obsolete': { stage: 3, next: '2026-11-28' },
    'w:able': { stage: 1, next: '2026-11-26' }
  } },
  FCE: { bookId: 'FCE', cursor: 7, words: { 'w:ability': { stage: 1 } } } // 未注册册
}
store.init()
const prunedKET = storage['wc_progress'].KET
ok(prunedKET.words['w:answer'] && prunedKET.words['w:able'] && prunedKET.words['w:obsolete'] === undefined, 'prune：孤儿清除、合法保留')
ok(storage['wc_progress'].FCE && storage['wc_progress'].FCE.cursor === 7, '未注册词书进度保留（不误删）')

// [语义回归] 仅星标（stage=0）不算已学 → cursor 停在该词之前，单词不会被永久跳过
storage['wc_progress'] = { KET: { bookId: 'KET', cursor: 5, words: { 'w:apple': { stage: 0, starred: true } } } }
store.init()
ok(store.getProgress().cursor === 0, '仅星标不算已学 → cursor 停在该词')

// 多词库隔离
store.saveSettings({ bookId: 'PET' })
const petProgress = store.getProgress()
ok(petProgress.bookId === 'PET' && petProgress.cursor === 0 && Object.keys(petProgress.words).length === 0, '切换 PET → 独立空进度')
store.saveProgress({ bookId: 'PET', cursor: 20, words: { 'w:generous': { stage: 1, next: '2026-11-26' } } })
store.saveSettings({ bookId: 'KET' })
ok(store.getProgress().cursor === 0, '切回 KET → KET 进度不受 PET 影响（cursor 为重算后值）')
ok(store.getProgress().words['w:generous'] === undefined, 'PET 词的进度不出现在 KET 册')

// 词库注册与元信息
const books = store.listBooks()
ok(books.length === 5 && books.some((b) => b.bookId === 'PET'), '词库注册表含 5 册')
ok(store.getBook('PET').words.length > 250, 'PET 词库量级正确', store.getBook('PET').words.length)
const petIds = new Set(store.getBook('PET').words.map((w) => w.id))
ok(store.getBook('KET').words.every((w) => petIds.has(w.id)), 'KET 全量包含于 PET（B1 ⊃ A2，优先学）')

// 生词本
storage['wc_progress'] = { KET: { bookId: 'KET', cursor: 1, words: { 'w:answer': { stage: 1, next: '2026-11-26' } } } }
const starred = store.toggleStar('w:answer')
ok(starred === true, 'toggleStar 首次 → true')
ok(store.getStarred().length === 1 && store.getStarred()[0].word === 'answer', '生词本查询')
store.toggleStar('w:answer')
ok(store.getStarred().length === 0, 'toggleStar 再次 → false')

// 统计
storage['wc_progress'] = {
  KET: {
    bookId: 'KET', cursor: 3,
    words: { 'w:answer': { stage: 6, mastered: true }, 'w:able': { stage: 2, next: '2026-11-26' } }
  }
}
storage['wc_daily'] = { '2026-11-24': {}, '2026-11-25': {} }
const stats = store.getStats()
ok(stats.total === store.getBook('KET').words.length, '统计总量 = 词库词数')
ok(stats.mastered === 1 && stats.reviewing === 1 && stats.learned === 2, '掌握/复习中/已学 统计')
ok(stats.streak === 2 && stats.checkinDays === 2, '连续打卡与累计天数')

// ---------- 错题本 ----------
storage['wc_settings'] = { bookId: 'KET', dailyNew: 10, reviewMax: 30, reviewFirst: false, autoPlay: true }
storage['wc_progress'] = {
  KET: {
    bookId: 'KET', cursor: 5,
    words: {
      'w:answer': { stage: 2, next: '2026-11-27', wrong: 3 },
      'w:able': { stage: 1, next: '2026-11-26', wrong: 1 },
      'w:apple': { stage: 3, next: '2026-11-28' } // 无 wrong → 不进错题本
    }
  }
}
let wrongList = store.getWrongList()
ok(wrongList.length === 2, '错题本只收 wrong>0 的词', wrongList.length)
ok(wrongList[0].id === 'w:answer' && wrongList[1].id === 'w:able', '按错误次数降序排列')
store.clearWrong('w:answer')
wrongList = store.getWrongList()
ok(wrongList.length === 1 && wrongList[0].id === 'w:able', '重刷成功后移出错题本')
const afterClear = store.getProgress().words['w:answer']
ok(afterClear.stage === 2 && afterClear.next === '2026-11-27', '清错题不影响复习计划（stage/next 保留）')
store.clearWrong('w:zzz999') // 不存在的词不崩
ok(true, 'clearWrong 容错不存在的词')

// ---------- 仅星标词不计入已学（review #1） ----------
storage['wc_progress'] = { KET: { bookId: 'KET', cursor: 0, words: { 'w:answer': { stage: 0, starred: true } } } }
storage['wc_settings'] = { bookId: 'KET', dailyNew: 10, reviewMax: 30, reviewFirst: false, autoPlay: true }
const starStats = store.getStats()
ok(starStats.learned === 0 && starStats.notLearned === starStats.total, '仅星标词不计入已学')

// ---------- logDaily 同日累加 + accuracy 派生（review #9） ----------
storage['wc_daily'] = {}
store.logDaily({ new: 5, review: 3, minutes: 4, correctCount: 7, totalCount: 8 })
store.logDaily({ new: 2, review: 1, minutes: 2, correctCount: 2, totalCount: 2 })
const dToday = store.getDaily()[s.todayStr()]
ok(dToday.new === 7 && dToday.review === 4 && dToday.minutes === 6, '同日多次学习 → 累加不覆盖', dToday)
ok(dToday.correctCount === 9 && dToday.totalCount === 10 && dToday.accuracy === 90, 'accuracy 由 correct/total 派生')

// ---------- 旧结构缺 bookId → 按当前词库兜底迁移（review #10） ----------
storage['wc_settings'] = { bookId: 'PET', dailyNew: 10, reviewMax: 30, reviewFirst: false, autoPlay: true }
storage['wc_progress'] = { cursor: 2, words: { 'w:generous': { stage: 1, next: '2026-11-26' } } }
store.init()
ok(storage['wc_progress'].PET && storage['wc_progress'].PET.words['w:generous'].stage === 1, '旧结构缺 bookId → 迁移到当前词库')
ok(store.getProgress().cursor === 0, '迁移后 cursor 重算到第一个未学词（PET words[0] 未学）')

// ---------- 冒号 id（w:word）全链路回归（真实 KET 词库，不 mock） ----------
console.log('\n========== 冒号 id 全链路（真实 KET 词库） ==========')
const ketBook = store.getBook('KET')
const realIds = ketBook.words.slice(0, 3).map((w) => w.id)
ok(realIds.length === 3 && realIds.every((x) => /^w:[a-z][a-z'-]*$/.test(x)), '真实 id 为 w:小写 格式', realIds)

const pColon = { bookId: 'KET', cursor: 0, words: {} }
const freshColon = s.pickFresh(ketBook, pColon, 3)
ok(freshColon.length === 3 && freshColon.map((w) => w.id).join() === realIds.join(), 'pickFresh 冒号 id 取词正确')

const pApplied = s.applyResults(pColon, { [realIds[0]]: { errors: 0 }, [realIds[1]]: { errors: 2 } }, '2026-11-25')
ok(pApplied.words[realIds[0]].stage === 1 && pApplied.words[realIds[1]].stage === 1 && pApplied.words[realIds[1]].wrong === 1, 'applyResults 冒号 id 写入进度')
ok(s.advanceCursor(pApplied, ketBook).cursor === 2, 'advanceCursor 冒号 id 推进到第一个未学词')

const pDue = { bookId: 'KET', cursor: 0, words: { [realIds[0]]: { stage: 1, next: '2026-11-24' } } }
const dueColon = s.pickDue(ketBook.words, pDue, '2026-11-25', 5)
ok(dueColon.length === 1 && dueColon[0].id === realIds[0], 'pickDue 冒号 id 复习入队')

// 冻结保护：lexicon 展开结果只读，改词条应静默失败（严格模式下抛错）
const frozenWord = ketBook.words[0]
let freezeOk = true
try {
  frozenWord.meaning = 'attempted mutation'
  freezeOk = frozenWord.meaning !== 'attempted mutation' || Object.isFrozen(frozenWord)
} catch (e) {
  freezeOk = true
}
ok(freezeOk, '词条对象只读（Object.freeze）防止跨册污染')

// ---------- 跟读通过分设置（默认 85，范围 60–100） ----------
storage['wc_settings'] = { bookId: 'KET', dailyNew: 10, reviewMax: 30, reviewFirst: false, autoPlay: true }
ok(store.getSettings().readPass === 85, '默认跟读通过分 85')
store.saveSettings({ readPass: 200 })
ok(store.getSettings().readPass === 100, '分数线上限 100')
store.saveSettings({ readPass: 10 })
ok(store.getSettings().readPass === 60, '分数线下限 60')

// ---------- score 跟读评分 ----------
console.log('\n========== score（跟读评分） ==========')
const sc = require('../utils/score')
ok(sc.normalize("Don't!") === "don't", '归一化：小写 + 去标点')
ok(sc.similarity('ability', 'Ability.') === 100, '完全一致 → 100')
ok(sc.similarity('ability', 'a bility') === 100, '忽略空格 → 100')
ok(sc.similarity('ability', 'the ability') === 90, '包含目标词 → 90')
ok(sc.similarity('ability', '') === 0, '空识别 → 0')
ok(sc.similarity('ability', 'able') < 85, '读成别的词 → 低于通过线', sc.similarity('ability', 'able'))
ok(sc.similarity('apple', 'apples') >= 80, '多读一个 s 仍在合理区间')
ok(sc.passed(85, 85) === true, '达到分数线 → 通过')
ok(sc.passed(84, 85) === false, '差 1 分 → 不通过')
ok(sc.passed(90, undefined) === true, '分数线缺省按 85')

// ---------- 会话快照（中断恢复） ----------
console.log('\n========== session（中断恢复） ==========')
const sess = require('../utils/session')
const sessWords = [
  { id: 'a', word: 'a', syllables: ['a'] },
  { id: 'b', word: 'b', syllables: ['b'] },
  { id: 'c', word: 'c', syllables: ['c'] }
]
const snap = sess.build({
  bookId: 'KET',
  round: 2,
  idx: 1,
  results: { a: { errors: 1 } },
  queue: [{ id: 'a' }, { id: 'b', isReview: true }, { id: 'c' }],
  elapsed: 60000
})
ok(snap.v === 1 && snap.date === s.todayStr(), 'build 写入版本与日期')
ok(sess.isValid(snap, 'KET') === true, '同日同词库 → 有效')
ok(sess.isValid(snap, 'PET') === false, '换词库 → 失效')
ok(sess.isValid(snap, 'KET', '2026-01-01') === false, '跨天 → 失效')
ok(sess.isValid(null, 'KET') === false, '空快照 → 失效')

const rs = sess.restore(snap, sessWords)
ok(rs && rs.queue.length === 3 && rs.round === 2 && rs.idx === 1, 'restore 还原队列/轮次/索引')
ok(rs.results.a.errors === 1 && rs.elapsed === 60000, 'restore 保留错误与已用时长')
ok(rs.queue[1].isReview === true, 'restore 保留复习标记')

const rs2 = sess.restore({ ...snap, queue: [{ id: 'a' }, { id: 'zzz' }], idx: 9 }, sessWords)
ok(rs2.queue.length === 1 && rs2.idx === 0, 'restore 剔除丢失词并夹紧索引')
ok(sess.restore({ ...snap, queue: [{ id: 'zzz' }] }, sessWords) === null, '词全部丢失 → null')
ok(sess.restore({ ...snap, round: 3, groupIdx: 99 }, sessWords).groupIdx === 0, '配对轮 groupIdx 夹紧')
ok(sess.restore({ ...snap, round: 3 }, sessWords).groups.length === 1, '配对轮按 5 词重组分组')

// store 会话读写
storage['wc_session'] = ''
ok(store.getSession() === null, '无会话 → null')
store.saveSession(snap)
ok(store.getSession().bookId === 'KET', '会话保存可读')
store.clearSession()
ok(!store.getSession(), '会话清除成功')

// ---------- 汇总 ----------
console.log(`\n========== 结果：${passed} 通过 / ${failed} 失败 ==========\n`)
process.exit(failed ? 1 : 0)

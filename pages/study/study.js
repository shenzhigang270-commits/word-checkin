/**
 * study — 学习页（三轮容器与调度）
 * 流程：轮1 认读（逐词）→ 轮2 拼读（逐词）→ 轮3 配对（5 词/组）→ 结算落盘
 */
const store = require('../../utils/store')
const scheduler = require('../../utils/scheduler')
const session = require('../../utils/session')

Page({
  data: {
    round: 1,
    idx: 0,
    queue: [],
    total: 0,
    freshCount: 0,
    reviewCount: 0,
    currentWord: null,
    syllablePool: [],
    groups: [],
    groupIdx: 0,
    currentGroup: [],
    results: {},
    empty: false,
    autoPlay: true,
    readPass: 85
  },

  onLoad() {
    const settings = store.getSettings()
    const book = store.getBook()

    // 1) 优先恢复当天未完成的学习（中断恢复）
    const snapshot = store.getSession()
    if (session.isValid(snapshot, settings.bookId) && this.restoreSnapshot(snapshot, book)) return

    // 2) 新建当日队列
    const progress = store.getProgress()
    const { queue, freshCount, reviewCount } = scheduler.buildDailyQueue(book, progress, settings)

    if (!queue.length) {
      this.setData({ empty: true })
      return
    }

    // 拼读干扰池：当日队列全部音节块（组件内会排除当前词自身的块）
    const poolSet = new Set()
    queue.forEach((item) => (item.word.syllables || []).forEach((s) => poolSet.add(s)))

    this.startTime = Date.now()
    this.setData(
      {
        queue,
        total: queue.length,
        freshCount,
        reviewCount,
        currentWord: queue[0].word,
        syllablePool: [...poolSet],
        autoPlay: settings.autoPlay,
        readPass: settings.readPass || 85
      },
      () => this.persistSession()
    )
  },

  /** 从快照恢复：词对象由词库还原，索引夹紧，失败则丢弃 */
  restoreSnapshot(snapshot, book) {
    const r = session.restore(snapshot, book.words)
    if (!r) {
      store.clearSession()
      return false
    }
    const settings = store.getSettings()
    const poolSet = new Set()
    r.queue.forEach((item) => (item.word.syllables || []).forEach((s) => poolSet.add(s)))

    this.startTime = Date.now() - (r.elapsed || 0)
    this.setData({
      queue: r.queue,
      total: r.queue.length,
      freshCount: r.queue.filter((x) => !x.isReview).length,
      reviewCount: r.queue.filter((x) => x.isReview).length,
      round: r.round,
      idx: r.idx,
      groupIdx: r.groupIdx,
      groups: r.groups,
      currentGroup: r.round === 3 ? r.groups[r.groupIdx] : [],
      currentWord: r.round === 3 ? (r.groups[r.groupIdx] || [])[0] || null : r.queue[r.idx].word,
      results: r.results,
      syllablePool: [...poolSet],
      autoPlay: settings.autoPlay,
      readPass: settings.readPass || 85,
      empty: false
    })
    const pos = r.round === 3 ? `${r.groupIdx + 1}/${r.groups.length}` : `${r.idx + 1}/${r.queue.length}`
    wx.showToast({ title: `已恢复上次进度 · 第${r.round}轮 ${pos}`, icon: 'none', duration: 2000 })
    return true
  },

  /** 保存会话快照（每次推进后调用，退出可续上） */
  persistSession() {
    if (this._finalized || this.data.empty || !this.data.queue.length) return
    const settings = store.getSettings()
    store.saveSession(
      session.build({
        bookId: settings.bookId,
        round: this.data.round,
        idx: this.data.idx,
        groupIdx: this.data.groupIdx,
        results: this.data.results,
        queue: this.data.queue.map((x) => ({ id: x.word.id, isReview: !!x.isReview })),
        elapsed: Date.now() - (this.startTime || Date.now())
      })
    )
  },

  // ============ 轮 1 · 认读 ============
  onReadDone() {
    this.nextWord()
  },
  /** 稍后再记：当前词推到本轮末尾重刷 */
  onReadLater(e) {
    const { wordId } = e.detail
    const { queue, idx } = this.data
    const item = queue[idx]
    if (!item || item.word.id !== wordId) return
    const moved = queue.splice(idx, 1)[0]
    queue.push(moved)
    this.setData({ queue, currentWord: queue[idx].word }, () => this.persistSession())
  },

  // ============ 轮 2 · 拼读 ============
  onSpellResult(e) {
    const { wordId, errors } = e.detail || {}
    // 只接受轮 2 且当前词的事件（防组件残留回调/重复 emit，review #7）
    if (this.data.round !== 2) return
    if (!this.data.currentWord || wordId !== this.data.currentWord.id) return
    if (this._advancing) return
    this._advancing = true
    this.addErrors(wordId, errors)
    this.nextWord()
    this._advancing = false
  },

  // ============ 轮 3 · 配对 ============
  onMatchDone(e) {
    // 只接受轮 3 事件；组索引推进幂等（防重复 emit 双跳，review #7）
    if (this.data.round !== 3) return
    if (this._groupDone) return
    this._groupDone = true
    const { results } = e.detail || {}
    for (const id in results) this.addErrors(id, results[id])
    const groupIdx = this.data.groupIdx + 1
    if (groupIdx >= this.data.groups.length) {
      this.finalize()
      return
    }
    this.setData({ groupIdx, currentGroup: this.data.groups[groupIdx] }, () => this.persistSession())
    this._groupDone = false
  },

  // ============ 调度 ============
  nextWord() {
    const idx = this.data.idx + 1
    if (idx < this.data.total) {
      this.setData({ idx, currentWord: this.data.queue[idx].word }, () => this.persistSession())
      return
    }
    if (this.data.round === 1) this.enterRound(2)
    else if (this.data.round === 2) this.enterRound(3)
  },
  enterRound(round) {
    if (round === 2) {
      this.setData({ round, idx: 0, currentWord: this.data.queue[0].word }, () => this.persistSession())
    } else if (round === 3) {
      // 5 词一组做配对
      const words = this.data.queue.map((item) => item.word)
      const groups = []
      for (let i = 0; i < words.length; i += session.GROUP_SIZE) groups.push(words.slice(i, i + session.GROUP_SIZE))
      this.setData({ round, groups, groupIdx: 0, currentGroup: groups[0] }, () => this.persistSession())
    }
  },
  /** 轮2/轮3 错误累计（>0 → 明日重见） */
  addErrors(wordId, errors) {
    const results = { ...this.data.results }
    const cur = results[wordId] || { errors: 0, isReview: this.isReviewWord(wordId) }
    results[wordId] = { ...cur, errors: cur.errors + (errors || 0) }
    this.setData({ results })
  },
  isReviewWord(wordId) {
    const item = this.data.queue.find((x) => x.word.id === wordId)
    return item ? item.isReview : false
  },

  // ============ 结算落盘 ============
  finalize() {
    if (this._finalized) return // 幂等锁（review #7）
    this._finalized = true

    const progress = store.getProgress()
    const book = store.getBook()
    const results = this.data.results

    // 合并应用：错误词明日重见，全对词按曲线升级（applyResults 保留 bookId）
    let nextProgress = scheduler.applyResults(progress, results)
    // 新词游标推进（跳过全部已开始学习的词，不限于本次队列）
    nextProgress = scheduler.advanceCursor(nextProgress, book)
    store.saveProgress(nextProgress)

    // 打卡日志（累加式；正确率由 correct/total 派生，review #9）
    const total = this.data.total
    const wrong = Object.values(results).filter((r) => r.errors > 0).length
    const minutes = Math.max(1, Math.round((Date.now() - this.startTime) / 60000))
    store.logDaily({
      new: this.data.freshCount,
      review: this.data.reviewCount,
      minutes,
      correctCount: Math.max(0, total - wrong),
      totalCount: total
    })

    store.clearSession() // 结算完成，快照作废
    wx.redirectTo({ url: '/pages/result/result' })
  }
})

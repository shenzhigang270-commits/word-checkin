/**
 * 轮 3 · 配对板：左英文右中文，点选配对
 * 事件：done {results: {wordId: {errors}}}
 * 错误策略：配错一次记 errors+1（达到阈值锁定正确项并放行，防止卡关）
 */
const audio = require('../../utils/audio')
const roundBase = require('../round-base')

Component({
  behaviors: [roundBase],
  properties: {
    /** 一组待配对词（建议 5 个） */
    words: {
      type: Array,
      value: []
    }
  },
  data: {
    leftList: [],
    rightList: [],
    selectedLeft: null, // wordId
    matched: {},        // wordId → true
    matchedCount: 0,
    errorsMap: {},      // wordId → 次数
    wrongPair: null,    // {left, right} 错闪动画
    locking: false,     // 错误锁定动画期间禁点（review #3）
    finished: false
  },
  observers: {
    words(list) {
      if (list && list.length) this.setup(list)
      else if (this.data.leftList.length) this.reset() // 空组清理残留状态（review #12）
    }
  },
  lifetimes: {
    detached() {
      this.clearTimers()
    }
  },
  methods: {
    setup(list) {
      this.clearTimers()
      this._submitted = false
      this.setData({
        leftList: [...list],
        rightList: this.shuffle([...list]),
        selectedLeft: null,
        matched: {},
        matchedCount: 0,
        errorsMap: {},
        wrongPair: null,
        locking: false,
        finished: false
      })
    },
    reset() {
      this.clearTimers()
      this._submitted = false
      this.setData({
        leftList: [],
        rightList: [],
        selectedLeft: null,
        matched: {},
        matchedCount: 0,
        errorsMap: {},
        wrongPair: null,
        locking: false,
        finished: false
      })
    },
    /** 统一定时器管理：换组/销毁时清理（review #5） */
    clearTimers() {
      if (this._timers) this._timers.forEach(clearTimeout)
      this._timers = []
    },
    delay(fn, ms) {
      this._timers = this._timers || []
      this._timers.push(setTimeout(fn, ms))
    },
    /** 完成统一出口：置 finished + 延迟派发一次 done（review #5） */
    finish() {
      if (this.data.finished) return
      this.setData({ finished: true, locking: false, selectedLeft: null })
      this.delay(() => {
        if (this._submitted) return
        this._submitted = true
        this.clearTimers()
        this.triggerEvent('done', { results: this.data.errorsMap })
      }, 600)
    },
    shuffle(arr) {
      const a = [...arr]
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[a[i], a[j]] = [a[j], a[i]]
      }
      // 右列乱序后保证至少一半不在原位，避免一眼全对
      if (a.every((w, i) => w.id === arr[i].id) && a.length > 1) {
        ;[a[0], a[1]] = [a[1], a[0]]
      }
      return a
    },
    onLeft(e) {
      if (this.data.finished || this.data.locking) return // review #3：动画/完成期禁点
      const { id } = e.currentTarget.dataset
      if (this.data.matched[id]) return
      this.setData({ selectedLeft: id })
    },
    onRight(e) {
      if (this.data.finished || this.data.locking) return // review #3
      const { id } = e.currentTarget.dataset
      const selected = this.data.selectedLeft
      if (!selected || this.data.matched[id]) return
      if (id === selected) {
        // 配对成功：读一次该单词，强化音形义联结
        const win = this.data.leftList.find((w) => w.id === id)
        if (win && audio.available()) audio.speak(win.word).catch(() => {})
        const matched = { ...this.data.matched, [id]: true }
        const count = Object.keys(matched).length
        this.setData({ matched, matchedCount: count, selectedLeft: null })
        if (count === this.data.leftList.length) this.finish()
        return
      }
      // 配错：红闪 + 记错（两词都计一次）；动画期间 locking 禁点（review #3/#5）
      const errorsMap = { ...this.data.errorsMap }
      errorsMap[selected] = (errorsMap[selected] || 0) + 1
      errorsMap[id] = (errorsMap[id] || 0) + 1
      this.addError()
      this.setData({ errorsMap, wrongPair: { left: selected, right: id }, locking: true })
      // 错 2 次的词自动揭示（锁定），保证流程不卡死
      const toLock = [selected, id].filter((wid) => errorsMap[wid] >= 2)
      this.delay(() => {
        if (this.data.finished) return
        const matched = { ...this.data.matched }
        toLock.forEach((wid) => (matched[wid] = true))
        const count = Object.keys(matched).length
        this.setData({ matched, matchedCount: count, selectedLeft: null, wrongPair: null, locking: false })
        if (count === this.data.leftList.length) this.finish()
      }, 500)
    }
  }
})

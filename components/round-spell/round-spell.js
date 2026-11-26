/**
 * 轮 2 · 拼读组块：自然拼读音节块 + 干扰块乱序，依次点选拼装
 * 事件：result {wordId, errors}
 * 策略：填满自动校验；错 2 次自动揭示答案并放行（errors ≥ 1 → 明日重见）
 */
const audio = require('../../utils/audio')
const roundBase = require('../round-base')
const FALLBACK_POOL = ['tion', 'ing', 'tor', 'ble', 'pre', 'mis', 'din', 'son']

Component({
  behaviors: [roundBase],
  properties: {
    /** 干扰音节池（父级从当日队列收集，保证干扰块贴近真实词形） */
    pool: {
      type: Array,
      value: []
    },
    /** 进入单词时自动播放一遍读音（与认读轮共用同一设置） */
    autoPlay: {
      type: Boolean,
      value: true
    }
  },
  data: {
    slots: [],      // [{text | null, ok}]
    candidates: [], // [{key, text, used}]
    state: 'input', // input | wrong | reveal | success
    shake: 0,
    ttsOk: true,
    playing: false
  },
  observers: {
    word(w) {
      if (w) this.setup(w)
    }
  },
  lifetimes: {
    attached() {
      this.setData({ ttsOk: audio.available() })
    },
    detached() {
      this.clearTimers()
    }
  },
  methods: {
    setup(w) {
      this.clearTimers()
      this._submitted = false
      this.reset()
      // 干扰块：合并外部池与兜底池，去重、排除当前词音节，乱序取 2（review #6：无循环，必然终止）
      const own = new Set(w.syllables)
      const merged = [...new Set([...(this.data.pool || []), ...FALLBACK_POOL])].filter((s) => !own.has(s))
      const distract = this.shuffle(merged).slice(0, 2)
      const blocks = this.shuffle([...w.syllables, ...distract])
      this.setData({
        slots: w.syllables.map(() => ({ text: null, ok: true })),
        candidates: blocks.map((text, i) => ({ key: `c${i}-${text}`, text, used: false })),
        state: 'input'
      })

      // 进入单词自动播放一遍读音（延迟等渲染稳定；切词/提交会清掉旧定时器）
      if (this.data.autoPlay && audio.available()) {
        this.delay(() => {
          if (this.data.word && this.data.word.id === w.id && this.data.state === 'input') {
            audio.speak(w.word).catch(() => this.setData({ ttsOk: false }))
          }
        }, 350)
      }
    },
    /** 手动重听（防重入） */
    play() {
      if (!this.data.word || this.data.playing || this.data.state === 'reveal') return
      this.setData({ playing: true })
      audio
        .speak(this.data.word.word)
        .catch(() => this.setData({ ttsOk: false }))
        .finally(() => this.setData({ playing: false }))
    },
    /** 统一定时器管理：换词/销毁时清理，防旧回调污染新状态（review #4） */
    clearTimers() {
      if (this._timers) this._timers.forEach(clearTimeout)
      this._timers = []
    },
    delay(fn, ms) {
      this._timers = this._timers || []
      this._timers.push(setTimeout(fn, ms))
    },
    shuffle(arr) {
      const a = [...arr]
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[a[i], a[j]] = [a[j], a[i]]
      }
      return a
    },
    /** 点候选块 → 填入第一个空槽（仅 input 态可操作，review #2） */
    pickCandidate(e) {
      if (this.data.state !== 'input') return
      const { index } = e.currentTarget.dataset
      const c = this.data.candidates[index]
      if (!c || c.used) return
      const slots = this.data.slots
      const slotIdx = slots.findIndex((s) => s.text === null)
      if (slotIdx === -1) return
      slots[slotIdx] = { text: c.text, ok: true }
      const candidates = this.data.candidates.map((x) => (x.key === c.key ? { ...x, used: true } : x))
      this.setData({ slots, candidates })
      if (slots.every((s) => s.text !== null)) this.check()
    },
    /** 点已填槽位 → 撤回（仅 input 态可操作，review #2） */
    removeSlot(e) {
      if (this.data.state !== 'input') return
      const { index } = e.currentTarget.dataset
      const slots = this.data.slots
      const s = slots[index]
      if (!s || s.text === null) return
      const candidates = this.data.candidates.map((x) => (x.text === s.text && x.used ? { ...x, used: false } : x))
      slots[index] = { text: null, ok: true }
      this.setData({ slots, candidates })
    },
    check() {
      const w = this.data.word
      const joined = this.data.slots.map((s) => s.text).join('')
      // 连字符词（check-in / T-shirt 等）：音节块不含连字符，两边同去连字符比较
      const pass = joined === w.word ||
        (w.word.indexOf('-') >= 0 && joined === w.word.replace(/-/g, ''))
      if (pass) {
        this.setData({ state: 'success' })
        this.delay(() => this.emit(), 900)
      } else {
        this.addError()
        const canReveal = this.data.errorCount >= 2
        if (canReveal) {
          // 揭示答案：正确块高亮，用户点继续
          this.setData({
            state: 'reveal',
            slots: w.syllables.map((s) => ({ text: s, ok: true })),
            candidates: this.data.candidates.map((x) => ({
              ...x,
              used: w.syllables.includes(x.text)
            }))
          })
        } else {
          // 错误：抖动提示，清空重拼
          this.setData({ state: 'wrong', shake: this.data.shake + 1 })
          this.delay(() => {
            if (this.data.state !== 'wrong') return
            this.setData({
              slots: this.data.slots.map(() => ({ text: null, ok: true })),
              candidates: this.data.candidates.map((x) => ({ ...x, used: false })),
              state: 'input'
            })
          }, 600)
        }
      }
    },
    /** 结果事件只发一次（review #4） */
    emit() {
      if (this._submitted) return
      this._submitted = true
      this.clearTimers()
      this.triggerEvent('result', {
        wordId: this.data.word.id,
        errors: this.data.errorCount
      })
    },
    onContinue() {
      this.emit()
    }
  }
})

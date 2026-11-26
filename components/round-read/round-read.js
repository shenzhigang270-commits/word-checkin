/**
 * 轮 1 · 认读卡：单词 + 音标 + 中文 + 发音/跟读评测
 * 事件：done（记住了） / later（稍后再记，父级推入本轮末尾重刷）
 *
 * 跟读评测：录音 → 同声传译插件识别 → 与目标词比对打分 → ≥ passline 通过
 * 评分只作练习反馈，不影响遗忘曲线进度
 */
const audio = require('../../utils/audio')
const score = require('../../utils/score')
const roundBase = require('../round-base')

Component({
  behaviors: [roundBase],
  properties: {
    autoPlay: {
      type: Boolean,
      value: true
    },
    /** 跟读通过分数线（设置页可调，默认 85） */
    passline: {
      type: Number,
      value: 85
    }
  },
  data: {
    playing: false,
    ttsOk: true,
    asrOk: true, // 识别能力（插件缺失时为 false，隐藏评测按钮）
    recState: '', // '' | 'recording' | 'pass' | 'fail'
    lastScore: 0,
    lastSaid: '',
    attempts: 0
  },
  observers: {
    word(w) {
      if (!w) return
      this.clearTimer()
      this.setData({ playing: false, recState: '', lastScore: 0, lastSaid: '', attempts: 0 })
      // 延迟到渲染完成后，且二次确认 autoPlay（规避属性初始化时序）
      this._timer = setTimeout(() => {
        this._timer = null
        if (this.data.autoPlay && this.data.word && this.data.word.id === w.id) this.play()
      }, 300)
    }
  },
  lifetimes: {
    attached() {
      this.setData({ ttsOk: audio.available(), asrOk: audio.canRecognize() })
    },
    detached() {
      this.clearTimer()
      audio.stopRecognize()
    }
  },
  methods: {
    clearTimer() {
      if (this._timer) clearTimeout(this._timer)
      this._timer = null
    },
    /** 播放期防重入（review #14） */
    play() {
      if (!this.data.word || this.data.playing || this.data.recState === 'recording') return
      this.setData({ playing: true })
      audio
        .speak(this.data.word.word)
        .catch(() => this.setData({ ttsOk: false }))
        .finally(() => this.setData({ playing: false }))
    },
    /** 点击词组朗读整句（播放/录音期忽略重复点击） */
    onPhraseTap(e) {
      const { en } = e.currentTarget.dataset
      if (!en || this.data.playing || this.data.recState === 'recording' || !audio.available()) return
      this.setData({ playing: true })
      audio
        .speak(en)
        .catch(() => this.setData({ ttsOk: false }))
        .finally(() => this.setData({ playing: false }))
    },
    /** 跟读评测：授权 → 录音识别 → 打分 */
    startEval() {
      const w = this.data.word
      if (!w || this.data.recState === 'recording' || this.data.playing) return
      if (!audio.canRecognize()) {
        wx.showToast({ title: '识别能力不可用', icon: 'none' })
        return
      }
      this.ensureRecordAuth().then((ok) => {
        if (!ok) {
          wx.showToast({ title: '需要麦克风权限才能评测', icon: 'none' })
          return
        }
        this.setData({ recState: 'recording', lastScore: 0, lastSaid: '' })
        audio
          .recognize({ duration: 5000 })
          .then((text) => this.judge(text))
          .catch(() => {
            this.setData({ recState: '' })
            wx.showToast({ title: '没听清，再试一次', icon: 'none' })
          })
      })
    },
    /** 评分：与目标词比对，≥ passline 通过 */
    judge(text) {
      const w = this.data.word
      if (!w) return
      const said = String(text || '').trim()
      const line = Number(this.data.passline) || 85
      const s = score.similarity(w.word, said)
      const ok = !!said && score.passed(s, line)
      this.setData({
        recState: ok ? 'pass' : 'fail',
        lastScore: s,
        lastSaid: said,
        attempts: this.data.attempts + 1
      })
      if (ok && wx.vibrateShort) wx.vibrateShort({ type: 'light' })
    },
    /** 麦克风授权（拒绝过则引导去设置） */
    ensureRecordAuth() {
      return new Promise((resolve) => {
        wx.getSetting({
          success: (res) => {
            const state = res.authSetting['scope.record']
            if (state === true) {
              resolve(true)
              return
            }
            if (state === false) {
              wx.showModal({
                title: '需要麦克风权限',
                content: '跟读评测需要使用麦克风录音，请在设置中允许',
                confirmText: '去设置',
                success: (r) => {
                  if (!r.confirm) {
                    resolve(false)
                    return
                  }
                  wx.openSetting({
                    success: (o) => resolve(!!o.authSetting['scope.record']),
                    fail: () => resolve(false)
                  })
                },
                fail: () => resolve(false)
              })
              return
            }
            wx.authorize({
              scope: 'scope.record',
              success: () => resolve(true),
              fail: () => resolve(false)
            })
          },
          fail: () => resolve(false)
        })
      })
    },
    onDone() {
      this.triggerEvent('done', { wordId: this.data.word.id })
    },
    onLater() {
      this.triggerEvent('later', { wordId: this.data.word.id })
    }
  }
})

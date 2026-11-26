/**
 * retest — 错题重刷：对单个错词做拼读测试
 * 拼对 → 移出错题本（清除 wrong 标记）；拼错 → 保留，明日再战
 */
const store = require('../../utils/store')

Page({
  data: {
    word: null,
    pool: []
  },

  onLoad(query) {
    const book = store.getBook()
    const raw = book.words.find((w) => w.id === (query.wordId || ''))
    if (!raw) {
      wx.navigateBack()
      return
    }
    // 附带错误次数（词表卡片展示用）
    const progress = store.getProgress()
    const st = progress.words[raw.id] || {}
    const word = { ...raw, wrongCount: st.wrong || 1 }
    // 干扰音节池：从词库随机采样（组件内会排除当前词自身的音节）
    const pool = []
    const others = book.words.filter((w) => w.id !== word.id)
    let guard = 0
    while (pool.length < 8 && guard++ < 200) {
      const w = others[Math.floor(Math.random() * others.length)]
      const s = w.syllables[Math.floor(Math.random() * (w.syllables || []).length)]
      if (s && !word.syllables.includes(s) && !pool.includes(s)) pool.push(s)
    }
    this.setData({ word, pool })
  },

  onSpellResult(e) {
    const { errors } = e.detail
    if (errors === 0) {
      store.clearWrong(this.data.word.id)
      wx.showToast({ title: '✓ 消灭成功，已移出错题本', icon: 'none' })
    } else {
      wx.showToast({ title: '差一点，明天再战', icon: 'none' })
    }
    setTimeout(() => wx.navigateBack(), 900)
  }
})

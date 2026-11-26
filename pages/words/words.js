/**
 * words — 词表页：全部单词 + 学习状态 + 星标（生词本）
 */
const store = require('../../utils/store')

const STATE_LABEL = {
  none: '未学',
  learning: '学习中',
  mastered: '已掌握',
  starred: '生词本'
}

Page({
  data: {
    keyword: '',
    filter: 'all', // all | starred | wrong | learning | mastered
    tabs: [
      { key: 'all', label: '全部' },
      { key: 'starred', label: '生词本' },
      { key: 'wrong', label: '错题本' },
      { key: 'learning', label: '学习中' },
      { key: 'mastered', label: '已掌握' }
    ],
    list: [],
    total: 0,
    wrongCount: 0
  },

  onShow() {
    // 接收跨页跳转意图（如"我的→生词本"，switchTab 不支持 query）
    const app = getApp()
    if (app.globalData.pendingFilter) {
      this.setData({ filter: app.globalData.pendingFilter })
      app.globalData.pendingFilter = null
    }
    this.refresh()
  },

  refresh() {
    const progress = store.getProgress()
    const book = store.getBook()
    const kw = this.data.keyword.trim().toLowerCase()
    const filter = this.data.filter

    let wrongTotal = 0
    const list = book.words
      .map((w) => {
        const st = progress.words[w.id] || {}
        if (st.wrong > 0) wrongTotal++
        return {
          ...w,
          starred: !!st.starred,
          wrong: st.wrong || 0,
          state: st.mastered ? 'mastered' : st.stage >= 1 ? 'learning' : 'none',
          stateLabel: st.mastered ? STATE_LABEL.mastered : st.stage >= 1 ? STATE_LABEL.learning : STATE_LABEL.none
        }
      })
      .filter((w) => {
        if (filter === 'starred' && !w.starred) return false
        if (filter === 'wrong' && w.wrong === 0) return false
        if (filter === 'learning' && w.state !== 'learning') return false
        if (filter === 'mastered' && w.state !== 'mastered') return false
        if (kw && !w.word.toLowerCase().includes(kw) && !w.meaning.includes(kw)) return false
        return true
      })

    // 错题本数量用角标展示（不再拼进标签文字，避免 tabs 换行）
    this.setData({ list, total: list.length, wrongCount: wrongTotal })
  },

  onSearch(e) {
    this.setData({ keyword: e.detail.value }, () => this.refresh())
  },
  onClear() {
    this.setData({ keyword: '' }, () => this.refresh())
  },
  onTab(e) {
    const { key } = e.currentTarget.dataset
    this.setData({ filter: key }, () => this.refresh())
  },
  onStar(e) {
    const { id } = e.currentTarget.dataset
    store.toggleStar(id)
    this.refresh()
  },

  /** 错题重刷：进入单词拼读测试页 */
  goRetest(e) {
    const { id } = e.currentTarget.dataset
    wx.navigateTo({ url: `/pages/retest/retest?wordId=${id}` })
  }
})

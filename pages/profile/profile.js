/**
 * profile — 我的：学习总览 + 设置/生词本入口
 */
const store = require('../../utils/store')

Page({
  data: {
    stats: null
  },

  onShow() {
    const book = store.getBook()
    this.setData({ stats: store.getStats(), bookName: book.name, bookVersion: book.version })
  },

  goSettings() {
    wx.navigateTo({ url: '/pages/settings/settings' })
  },
  goStarred() {
    // switchTab 不能带参数，通过 globalData 传递过滤意图
    getApp().globalData.pendingFilter = 'starred'
    wx.switchTab({ url: '/pages/words/words' })
  }
})

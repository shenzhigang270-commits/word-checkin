/**
 * settings — 设置页：词库 / 每日数量 / 队列策略 / 发音
 * 改动即时生效（store 单一出口落盘）
 */
const store = require('../../utils/store')
const scheduler = require('../../utils/scheduler')

Page({
  data: {
    books: [],
    settings: null,
    estimate: 0,
    finishDate: ''
  },

  onShow() {
    const books = store.listBooks()
    const settings = store.getSettings()
    const booksView = books.map((b) => ({ ...b, active: b.bookId === settings.bookId }))
    this.setData({ books: booksView, settings }, () => this.refreshEstimate())
  },

  refreshEstimate() {
    const { settings } = this.data
    const book = store.getBook(settings.bookId)
    const estimate = scheduler.estimateDays(book.words.length, settings.dailyNew)
    const finish = new Date()
    finish.setDate(finish.getDate() + estimate)
    this.setData({
      estimate,
      finishDate: `${finish.getFullYear()}/${finish.getMonth() + 1}/${finish.getDate()}`
    })
  },

  onBookTap(e) {
    const { bookId } = e.currentTarget.dataset
    const settings = store.saveSettings({ bookId })
    this.setData({ settings }, () => this.refreshEstimate())
    this.refreshBooks()
    wx.showToast({ title: `已切换到 ${store.getBook(bookId).name}，进度独立`, icon: 'none' })
  },
  refreshBooks() {
    const settings = this.data.settings
    this.setData({
      books: this.data.books.map((b) => ({ ...b, active: b.bookId === settings.bookId }))
    })
  },

  onDailyNew(e) {
    const settings = store.saveSettings({ dailyNew: e.detail.value })
    this.setData({ settings }, () => this.refreshEstimate())
  },
  onReviewMax(e) {
    const settings = store.saveSettings({ reviewMax: e.detail.value })
    this.setData({ settings })
  },
  onReviewFirst(e) {
    const settings = store.saveSettings({ reviewFirst: e.detail.value })
    this.setData({ settings })
  },
  onAutoPlay(e) {
    const settings = store.saveSettings({ autoPlay: e.detail.value })
    this.setData({ settings })
  },
  onReadPass(e) {
    const settings = store.saveSettings({ readPass: e.detail.value })
    this.setData({ settings })
  }
})

/**
 * result — 打卡结算页：当日数据 + 连续天数 + 预估
 */
const store = require('../../utils/store')
const scheduler = require('../../utils/scheduler')

Page({
  data: {
    today: null,
    streak: 0,
    remainDays: 0,
    finishDate: '',
    noData: false
  },

  onShow() {
    const daily = store.getDaily()
    const today = daily[scheduler.todayStr()]
    if (!today) {
      this.setData({ noData: true })
      return
    }
    const settings = store.getSettings()
    const stats = store.getStats()
    const remainDays = scheduler.estimateDays(stats.notLearned || 1, settings.dailyNew)
    const finish = new Date()
    finish.setDate(finish.getDate() + remainDays)
    this.setData({
      today,
      streak: stats.streak,
      remainDays,
      finishDate: `${finish.getFullYear()}/${finish.getMonth() + 1}/${finish.getDate()}`,
      noData: false
    })
  },

  backHome() {
    wx.switchTab({ url: '/pages/index/index' })
  },

  onShareAppMessage() {
    const t = this.data.today || {}
    return {
      title: `今日打卡成功：${t.new || 0} 新词 + ${t.review || 0} 复习，正确率 ${t.accuracy || 0}%`,
      path: '/pages/index/index',
      imageUrl: '/images/share.png'
    }
  },
  onShareTimeline() {
    const t = this.data.today || {}
    return {
      title: `今日打卡成功：${t.new || 0} 新词 + ${t.review || 0} 复习`,
      query: '',
      imageUrl: '/images/share.png'
    }
  }
})

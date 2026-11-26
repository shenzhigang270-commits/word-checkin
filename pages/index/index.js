/**
 * index — 首页仪表盘：今日任务、打卡状态、进度与预估
 */
const store = require('../../utils/store')
const scheduler = require('../../utils/scheduler')
const session = require('../../utils/session')

const WEEK = ['日', '一', '二', '三', '四', '五', '六']

Page({
  data: {
    greeting: '',
    dateLabel: '',
    freshCount: 0,
    reviewCount: 0,
    taskState: 'ready', // ready | done
    streak: 0,
    stats: null,
    percent: 0,
    remainDays: 0,
    finishDate: '',
    last7: [],
    resuming: false,
    resumeLabel: '开始学习 · 三轮闯关'
  },

  onShow() {
    const settings = store.getSettings()
    const progress = store.getProgress()
    const book = store.getBook()
    const daily = store.getDaily()
    const today = scheduler.todayStr()

    const { freshCount, reviewCount } = scheduler.buildDailyQueue(book, progress, settings)
    const taskState = freshCount + reviewCount === 0 ? 'done' : 'ready'

    const stats = store.getStats()
    const remainDays = scheduler.estimateDays(stats.notLearned || book.words.length, settings.dailyNew)
    const finish = new Date()
    finish.setDate(finish.getDate() + remainDays)

    const now = new Date()
    const hour = now.getHours()
    const greeting = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'

    const last7 = []
    for (let i = 6; i >= 0; i--) {
      const day = scheduler.addDays(today, -i)
      last7.push({
        label: WEEK[new Date(day.replace(/-/g, '/')).getDay()],
        date: day.slice(5),
        done: !!daily[day],
        isToday: i === 0
      })
    }

    // 未完成的学习会话 → 按钮改为「继续」
    const snapshot = store.getSession()
    const resuming = session.isValid(snapshot, settings.bookId)

    this.setData({
      greeting,
      dateLabel: `${now.getMonth() + 1}月${now.getDate()}日`,
      bookName: book.name,
      resuming,
      resumeLabel: resuming ? `继续上次学习 · 第 ${snapshot.round} 轮` : '开始学习 · 三轮闯关',
      freshCount,
      reviewCount,
      taskState,
      streak: stats.streak,
      stats,
      percent: stats.total ? Math.round((stats.learned / stats.total) * 100) : 0,
      remainDays,
      finishDate: `${finish.getFullYear()}/${finish.getMonth() + 1}/${finish.getDate()}`,
      last7
    })
  },

  goStudy() {
    if (this.data.taskState === 'done') {
      wx.navigateTo({ url: '/pages/result/result' })
      return
    }
    wx.navigateTo({ url: '/pages/study/study' })
  },
  goSettings() {
    wx.navigateTo({ url: '/pages/settings/settings' })
  },

  onShareAppMessage() {
    return {
      title: `我在用「单词轻松刷」背 KET 单词，已连续打卡 ${this.data.streak} 天`,
      path: '/pages/index/index',
      imageUrl: '/images/share.png'
    }
  },
  onShareTimeline() {
    return {
      title: '单词轻松刷 · 遗忘曲线三轮闯关，每天 10 分钟',
      query: '',
      imageUrl: '/images/share.png'
    }
  }
})

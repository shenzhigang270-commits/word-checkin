const store = require('./utils/store')

App({
  onLaunch() {
    // 初始化本地数据（首启默认设置：KET / 每日 10 新词）
    store.init()
  },

  globalData: {
    // 跨页跳转意图（switchTab 不支持 query，如"我的→生词本"）
    pendingFilter: null
  }
})

/**
 * round-base — 三轮组件公共行为
 * 统一契约：接收 word，抛出带 errors 计数的结果事件
 */
module.exports = Behavior({
  properties: {
    /** 词对象 {id, word, phonetic, pos, meaning, syllables} */
    word: {
      type: Object,
      value: null
    }
  },
  data: {
    errorCount: 0
  },
  methods: {
    reset() {
      this.setData({ errorCount: 0 })
    },
    addError() {
      this.setData({ errorCount: this.data.errorCount + 1 })
    }
  }
})

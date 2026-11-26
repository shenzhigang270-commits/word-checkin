// 轮次指示器：● ○ ○
Component({
  properties: {
    current: {
      type: Number,
      value: 1
    },
    labels: {
      type: Array,
      value: ['认读', '拼读', '配对']
    }
  }
})

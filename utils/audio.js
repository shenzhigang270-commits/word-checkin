/**
 * audio.js — 发音适配器（TTS：微信「同声传译」插件）
 * 已内置降级链路：插件不可用 → 按钮置灰提示，业务流程不受影响
 *
 * 启用真实发音（发布前）：
 *  1. mp.weixin.qq.com 后台 → 设置 → 第三方设置 → 添加插件「同声传译」
 *  2. app.json 增加：
 *     "plugins": { "WechatSI": { "version": "0.3.10", "provider": "wx069ba97219f66d99" } }
 *  3. 本模块自动生效，无需改其他代码
 */
let plugin = null
let ready = false
const cache = {} // text -> 临时音频文件路径（避免重复合成）

function init() {
  if (ready) return plugin !== null
  ready = true
  try {
    // 未在 app.json 声明插件时 requirePlugin 会抛错 → 降级
    plugin = requirePlugin('WechatSI')
  } catch (e) {
    plugin = null
  }
  return plugin !== null
}

/** 是否可用（页面据此显示/置灰发音按钮） */
function available() {
  if (!ready) init()
  return plugin !== null
}

/** 播放英文单词；rate: 'normal' | 'slow'（跟读用慢速）
 *  speed 0-100：单词播报用 60（从容清晰，90 过快显机械），跟读示范用 40 */
function speak(text, rate = 'normal') {
  return new Promise((resolve, reject) => {
    if (!available()) {
      reject(new Error('TTS_UNAVAILABLE'))
      return
    }
    const key = `${text}|${rate}`
    if (cache[key]) {
      play(cache[key]).then(resolve).catch(reject)
      return
    }
    plugin.textToSpeech({
      lang: 'en_US',
      tts: true,
      content: text,
      speed: rate === 'slow' ? 40 : 60,
      success(res) {
        cache[key] = res.filename
        play(res.filename).then(resolve).catch(reject)
      },
      fail(err) {
        reject(err)
      }
    })
  })
}

function play(filepath) {
  return new Promise((resolve, reject) => {
    const audio = wx.createInnerAudioContext()
    audio.src = filepath
    audio.onEnded(() => {
      audio.destroy()
      resolve()
    })
    audio.onError((e) => {
      audio.destroy()
      reject(e)
    })
    audio.play()
  })
}

// ---------- 语音识别（跟读评测用，来自同一插件的 ASR 能力） ----------
let recog = null

function recognition() {
  if (!available()) return null
  if (!recog) {
    try {
      recog = plugin.getRecordRecognitionManager()
    } catch (e) {
      recog = null
    }
  }
  return recog
}

/** 识别能力是否可用 */
function canRecognize() {
  return !!recognition()
}

/**
 * 录音并识别，结束后返回识别文本
 * @param {{duration?: number}} opts duration 最长录音时长（ms）
 */
function recognize(opts = {}) {
  return new Promise((resolve, reject) => {
    const mgr = recognition()
    if (!mgr) {
      reject(new Error('ASR_UNAVAILABLE'))
      return
    }
    let done = false
    const finish = (fn, val) => {
      if (done) return
      done = true
      mgr.onStop = () => {}
      mgr.onError = () => {}
      fn(val)
    }
    mgr.onStop = (res) => finish(resolve, (res && res.result) || '')
    mgr.onError = (err) => finish(reject, err)
    try {
      mgr.start({ lang: 'en_US', duration: opts.duration || 5000 })
    } catch (e) {
      finish(reject, e)
    }
  })
}

/** 主动结束录音（页面卸载/提前完成） */
function stopRecognize() {
  if (!recog) return
  try {
    recog.stop()
  } catch (e) {
    /* 忽略 */
  }
}

module.exports = { init, available, speak, canRecognize, recognize, stopRecognize }

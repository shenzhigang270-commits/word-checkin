rchive skipped (archive-menu-item-not-found).
[browser] ChatGPT browser slot a790c49e release decision: isLastLease=true; remaining=0; remainingSessions=none.
[browser] ChatGPT browser slot a790c49e is final; terminating shared Chrome (session=wc-code-review-2; controllerPid=39928; chromePid=38228; chromePort=62648; target=F39450599FA534729E18C2B5BFE0FCE5; launch=reused).
[browser] Released ChatGPT browser slot a790c49e.
[browser] Model selection evidence: requestedKey=gpt-5.5-pro; target=GPT-5.5; resolvedLabel=Auto; status=already-selected; strategy=current; verified=no; source=chatgpt-model-picker; capturedAt=2026-11-25T12:15:02.560Z
Answer:
# **微信小程序代码审查报告**

**审查范围：** 遗忘曲线调度、多词库进度隔离与迁移、三轮组件状态机、学习流程编排，以及影响日常使用的数据一致性问题。

**总体结论：** 当前代码的主流程设计比较清晰，模块职责也基本合理，但存在几个可能直接造成用户无法继续学习、单词永久漏学、进度统计错误或重复结算的问题。

其中，最值得优先修复的是：

1. 星标未学习单词会导致它永远无法进入新词队列。
2. 拼读组件存在异步定时器与状态切换竞争，可能清空用户正在输入的内容。
3. 配对组件的自动揭示逻辑会错误地同时锁定两个单词。
4. 学习流程缺少事件幂等保护，可能重复推进轮次。
5. 每日记录实际上是覆盖而非累加，多次学习后统计失真。

以下按严重程度列出具体问题。

## **1. [P0] 星标未学习单词会被永久跳过**



严重

`utils/store.js:108-113`、`utils/scheduler.js:38-47`



**问题：**

`toggleStar()` 对尚未学习的单词创建了进度记录：

```
const st = p.words[wordId] || { stage: 0, wrong: 0 }
p.words[wordId] = { ...st, starred: !st.starred }
```

但新词选择使用：

```
if (!progress.words[w.id]) out.push(w)
```

这意味着只要用户给一个未学习单词加星标，该单词就会被认定为已经开始学习，永远不会再进入新词队列。

同时，`getStats()`：

```
if (!st) continue
learned++
```

也会把仅有星标、实际没有学习过的单词统计为已学。

**影响：**

- 用户可能无意中永久跳过某些单词。
- 已学数量虚高，未学习数量虚低。
- 新词游标可能长期停留在异常位置。
- 星标功能直接破坏学习进度。

**建议修复：**

将「是否开始学习」与「是否存在进度记录」分离。不要通过 `progress.words[id]` 是否存在判断新词状态。

例如：

```
function isLearned(state) {
  return !!state && state.stage >= 1
}

function pickFresh(book, progress, count) {
  const out = []
  let i = progress.cursor

  while (out.length < count && i < book.words.length) {
    const w = book.words[i]
    if (!isLearned(progress.words[w.id])) {
      out.push(w)
    }
    i++
  }

  return out
}
```

`getStats()` 也应根据实际学习状态计算，而不是根据对象是否存在计算。

另外，星标状态最好独立于学习状态存储。

## **2. [P1] 拼读组件错误状态下仍允许输入，定时器会清空新输入**



高危

`components/round-spell/round-spell.js:57-80、101-110`



**问题：**

拼读错误后：

```
this.setData({
  state: 'wrong',
  shake: this.data.shake + 1
})

setTimeout(() => {
  this.setData({
    slots: this.data.slots.map(() => ({ text: null, ok: true })),
    candidates: this.data.candidates.map((x) => ({
      ...x,
      used: false
    })),
    state: 'input'
  })
}, 600)
```

但 `pickCandidate()` 只禁止：

```
if (
  this.data.state === 'reveal' ||
  this.data.state === 'success'
) return
```

没有禁止 `wrong` 状态。

因此，错误提示的 600ms 内用户仍可以点击候选块。

**可能出现的场景：**

1. 用户拼错。
2. 组件进入 `wrong` 状态。
3. 用户立即开始重新拼写。
4. 600ms 定时器执行。
5. 用户刚输入的内容被清空。

这会造成明显的交互异常。

**建议修复：**

```
pickCandidate(e) {
  if (this.data.state !== 'input') return

  // 原有逻辑
}
```

`removeSlot()` 同样应该限制为 `input` 状态：

```
removeSlot(e) {
  if (this.data.state !== 'input') return

  // 原有逻辑
}
```

建议将所有状态转换统一为明确的状态机，避免每个事件分别判断部分状态。

## **3. [P1] 配对组件达到错误阈值时，会同时锁定两个单词**



高危

`components/round-match/round-match.js:77-90`



**问题：**

当前代码：

```
const toLock = [selected, id].filter(
  (wid) => errorsMap[wid] >= 2
)

if (toLock.length) {
  const matched = { ...this.data.matched }
  toLock.forEach((wid) => (matched[wid] = true))
}
```

这里虽然检查了哪些单词达到两次错误，但实际锁定逻辑存在额外问题：两个单词的错误次数是分别累计的，达到阈值的单词才应该被锁定。

当前代码的 `filter()` 本身能筛出达到阈值的单词，因此这一处的锁定集合计算是正确的。

**真正的问题在于：** 组件没有处理被锁定单词对应的右侧选项与左侧选项状态之间的明确一致性，也没有对锁定操作建立独立的揭示状态。

特别是用户仍可以在 500ms 延迟期间继续操作，因为 `onLeft()` 和 `onRight()` 没有检查 `finished` 或锁定过渡状态。

此外，错误的两端均累计错误：

```
errorsMap[selected] = (errorsMap[selected] || 0) + 1
errorsMap[id] = (errorsMap[id] || 0) + 1
```

这意味着一个单词可能因为其他单词的错误配对而达到揭示阈值。

**建议修复：**

首先明确业务规则：

- 如果一次错误配对应当同时惩罚两个单词，则保留双向计数。
- 如果只惩罚用户当前选择的英文单词，则只累计 `selected`。
- 锁定时应只揭示实际达到阈值的单词。
- 锁定期间禁止继续操作。

例如增加：

```
data: {
  // ...
  locking: false
}
```

错误处理时：

```
if (toLock.length) {
  this.setData({ locking: true })

  // 揭示达到阈值的单词
}
```

在左右点击入口统一检查：

```
if (this.data.finished || this.data.locking) return
```

另外，建议在锁定后立即更新可操作状态，而不是等 500ms 定时器结束才更新。

## **4. [P1] 拼读组件可能重复触发 result 事件**



高危

`components/round-spell/round-spell.js:82-121`



**问题：**

拼对时：

```
this.setData({ state: 'success' })
setTimeout(() => this.emit(), 900)
```

揭示答案时：

```
this.setData({
  state: 'reveal',
  // ...
})
```

用户点击继续：

```
onContinue() {
  this.emit()
}
```

`onContinue()` 没有设置已提交标志，也没有修改状态。

因此，如果用户连续点击继续按钮，就可能多次触发：

```
this.triggerEvent('result', {
  wordId: this.data.word.id,
  errors: this.data.errorCount
})
```

成功状态下也存在异步重复触发风险：如果组件复用或状态切换，旧定时器可能继续执行。

**影响：**

`study.js` 的 `onSpellResult()` 每收到一次事件就执行：

```
this.nextWord()
```

重复事件可能跳过单词，甚至提前进入下一轮。

**建议修复：**

增加提交锁：

```
data: {
  // ...
  submitted: false
}
```

统一事件出口：

```
emit() {
  if (this.data.submitted) return

  this.setData({ submitted: true })

  this.triggerEvent('result', {
    wordId: this.data.word.id,
    errors: this.data.errorCount
  })
}
```

在 `setup()` 中重置：

```
submitted: false
```

同时应在单词切换时取消旧定时器，防止旧单词的延迟回调提交新单词的结果。

## **5. [P1] 配对组件存在重复完成事件及定时器竞争**



高危

`components/round-match/round-match.js:57-97`



**问题：**

配对完成后：

```
setTimeout(() => {
  this.triggerEvent('done', {
    results: this.data.errorsMap
  })
}, 600)
```

这里存在三个风险：

1. 没有在 `onLeft()`、`onRight()` 中检查 `finished`。
2. 没有统一的 `done` 提交锁。
3. 定时器回调读取的是执行时的 `this.data.errorsMap`，而不是完成时的结果快照。

尤其是错误锁定路径：

```
setTimeout(() => {
  this.setData({
    matched,
    matchedCount: Object.keys(matched).length,
    selectedLeft: null,
    wrongPair: null
  })

  if (Object.keys(matched).length === this.data.words.length) {
    this.setData({ finished: true })
    setTimeout(() => {
      this.triggerEvent('done', {
        results: this.data.errorsMap
      })
    }, 600)
  }
}, 500)
```

在 500ms 等待期间，用户仍可以继续点击，造成状态与待执行回调不一致。

**建议修复：**

增加：

```
data: {
  // ...
  submitted: false,
  locking: false
}
```

完成时使用统一方法：

```
finish() {
  if (this.data.submitted) return

  this.setData({
    finished: true,
    submitted: true
  })

  const results = { ...this.data.errorsMap }

  this.triggerEvent('done', { results })
}
```

并在左右点击入口统一检查：

```
if (
  this.data.finished ||
  this.data.locking ||
  this.data.submitted
) return
```

定时器应该保存句柄，并在重新 setup 或组件卸载时清理。

## **6. [P1] 拼读干扰块生成存在无限循环风险**



高危

`components/round-spell/round-spell.js:32-41`



**问题：**

```
while (
  distract.length <
  Math.min(2, pool.length + FALLBACK_POOL.length)
) {
  const src = pool.length ? pool : FALLBACK_POOL
  const s = src[Math.floor(Math.random() * src.length)]

  if (!own.has(s) && !distract.includes(s)) {
    distract.push(s)
  }

  if (
    pool.length &&
    distract.length >= Math.min(2, pool.length)
  ) break
}
```

循环依赖随机选取不同的干扰块，但没有保证候选集合中存在足够多的有效元素。

例如：

- `pool` 中有两个元素，但两个元素内容相同。
- `FALLBACK_POOL` 中可用元素不足两个。
- 当前单词的音节覆盖了所有可用干扰块。

此时循环无法达到目标数量，也没有退出条件，会造成 JS 线程持续执行。

**影响：**

进入拼读轮时页面可能直接卡死，属于严重的单词数据依赖型故障。

**建议修复：**

先过滤、去重，再抽样，不要使用无限随机重试：

```
const own = new Set(w.syllables || [])

const candidates = [...new Set([
  ...(this.data.pool || []),
  ...FALLBACK_POOL
])].filter(s => !own.has(s))

const distract = this.shuffle(candidates).slice(0, 2)
```

这样即使有效干扰块不足两个，也不会卡死。

另外建议校验：

```
if (!Array.isArray(w.syllables) || !w.syllables.length) {
  // 显示数据异常或使用备用拼读逻辑
}
```

## **7. [P1] 学习页没有防止重复事件推进，可能跳词或提前结算**



高危

`pages/study/study.js:54-85、88-105、121-145`



**问题：**

当前轮次推进完全依赖子组件事件：

```
onSpellResult(e) {
  const { wordId, errors } = e.detail
  this.addErrors(wordId, errors)
  this.nextWord()
}
```

这里没有验证：

- 当前是否真的处于第二轮。
- `wordId` 是否等于当前单词。
- 该单词是否已经提交过。
- 是否已经进入下一轮。

第三轮也有相同问题：

```
onMatchDone(e) {
  const { results } = e.detail
  // ...
  const groupIdx = this.data.groupIdx + 1
}
```

没有检查当前组是否已经完成。

**影响：**

只要子组件因为定时器竞争或重复点击多发一次事件，父页面就会：

- 跳过当前单词。
- 跳过配对组。
- 重复累计错误。
- 提前调用 `finalize()`。
- 重复写入学习结果。

这是前面两个子组件问题会进一步放大的地方。

**建议修复：**

在父页面增加已提交集合，建立双重保护。

例如：

```
data: {
  // ...
  spellSubmitted: {},
  matchSubmitted: {}
}
```

拼读事件：

```
onSpellResult(e) {
  if (this.data.round !== 2) return

  const { wordId, errors } = e.detail

  const current = this.data.queue[this.data.idx]
  if (!current || current.word.id !== wordId) return

  if (this.data.spellSubmitted[wordId]) return

  this.setData({
    spellSubmitted: {
      ...this.data.spellSubmitted,
      [wordId]: true
    }
  })

  this.addErrors(wordId, errors)
  this.nextWord()
}
```

第三轮使用组索引作为幂等标识。

另外，`finalize()` 本身也应该设置 `finalized` 锁，避免重复落盘。

## **8. [P1] 遗忘曲线错误降级时没有清除 mastered**



中高

`utils/scheduler.js:79-95`



**问题：**

错误时：

```
next.words[id] = {
  ...prev,
  stage: 1,
  next: addDays(today, INTERVALS[0]),
  wrong: (prev.wrong || 0) + 1
}
```

这里保留了 `prev.mastered`。

如果一个已掌握单词重新进入学习队列并答错，它会出现：

```
{
  stage: 1,
  mastered: true
}
```

而 `isDue()`：

```
if (!state || state.mastered) return false
```

会直接将其排除。

也就是说，虽然 stage 已降级，但调度器仍认为它已经掌握。

正常流程下 mastered 单词不会被自动加入复习队列，因此触发概率较低，但这属于调度状态不一致问题，对人工重刷、数据恢复、未来功能扩展尤其危险。

**建议修复：**

错误降级时显式清除掌握标记：

```
next.words[id] = {
  ...prev,
  stage: 1,
  next: addDays(today, INTERVALS[0]),
  wrong: (prev.wrong || 0) + 1,
  mastered: false
}
```

同时建议将 `mastered` 视为由 stage 推导的状态，避免出现互相矛盾的数据。

## **9. [P1] 每日学习记录不是增量统计，多次学习会覆盖之前的数据**



中高

`utils/store.js:97-105`



**问题：**

注释写的是：

```
/** 增量记录当日数据 {new, review, minutes, accuracy} */
```

但实际实现：

```
const cur = all[today] || {
  new: 0,
  review: 0,
  minutes: 0,
  accuracy: 0
}

all[today] = { ...cur, ...patch }
```

这是覆盖，不是累加。

例如：

用户当天学习两次：

| 指标 | 第一次 | 第二次 | 当前最终记录 |
| -- | --- | --- | ------ |
| 新词 | 10  | 10  | 10     |
| 复习 | 5   | 8   | 8      |
| 分钟 | 12  | 15  | 15     |

实际应该记录：

- 新词：20
- 复习：13
- 分钟：27

**影响：**

- 首页每日学习统计失真。
- 学习时长被低估。
- 多次学习无法正确反映实际学习量。
- 每日打卡虽然仍然成立，但学习数据不准确。

**建议修复：**

数量型指标应该累加：

```
all[today] = {
  new: cur.new + (patch.new || 0),
  review: cur.review + (patch.review || 0),
  minutes: cur.minutes + (patch.minutes || 0),
  accuracy: calculateWeightedAccuracy(cur, patch)
}
```

准确率不能直接累加或简单覆盖。

建议额外记录：

```
{
  correctCount: 0,
  totalCount: 0
}
```

最后通过：

```
accuracy = Math.round(correctCount / totalCount * 100)
```

计算当日整体正确率。

## **10. [P1] 旧版进度迁移可能将用户进度绑定到错误词库**



中高

`utils/store.js:37-48`



**问题：**

迁移逻辑：

```
if (raw && typeof raw.cursor === 'number' && raw.words) {
  wx.setStorageSync(KEYS.PROGRESS, {
    [raw.bookId || 'KET']: raw
  })
}
```

当旧版本没有保存 `bookId` 时，直接默认迁移到 KET。

但当前用户设置可能是：

```
{
  bookId: 'PET'
}
```

这时旧进度会被迁移到 KET，用户切换到 PET 后看到的却是空进度。

这里需要明确旧版本的单册进度究竟对应：

- 固定默认 KET。
- 还是用户当时实际选择的词库。

不能无条件假设。

**建议修复：**

如果历史版本没有 `bookId`，应根据历史设置或明确的旧版本业务规则确定归属。

例如：

```
const settings = getSettings()

const legacyBookId =
  raw.bookId ||
  settings.bookId ||
  'KET'
```

注意：如果旧版本设置结构也发生过变化，需要单独兼容。

**另外一个迁移边界：**

`migrateProgress()` 只识别：

```
raw.cursor
raw.words
```

建议同时校验 `words` 是否为对象、`cursor` 是否有效，并确保迁移不会覆盖已经存在的多词库结构。

迁移最好增加版本标识，做到可重复执行、可验证，而不是仅依赖对象形状判断。

## **11. [P2] 新词游标可能长期无法前进**



中

`utils/scheduler.js:38-47、101-107`



**问题：**

`pickFresh()` 从 `progress.cursor` 开始扫描：

```
let i = progress.cursor

while (out.length < count && i < book.words.length) {
  const w = book.words[i]

  if (!progress.words[w.id]) out.push(w)

  i++
}
```

而游标推进：

```
while (
  cursor < book.words.length &&
  idSet.has(book.words[cursor].id)
) cursor++
```

如果游标位置对应的单词已经有进度记录，但不在本次 `learnedIds` 中，游标就不会继续前进。

典型场景：

1. 游标指向单词 A。
2. A 已经因为历史数据或星标创建了进度记录。
3. 本次新词队列从 B 开始。
4. 学完 B、C 后调用 `advanceCursor()`。
5. 因为 A 不在 `learnedIds` 中，游标仍然停在 A。

虽然 `pickFresh()` 会跳过 A，短期不会造成重复学习，但游标语义已经失效。

**建议修复：**

游标应该推进到第一个真正尚未学习的单词，而不是只检查本次学习的 ID：

```
function advanceCursor(progress, book) {
  let cursor = progress.cursor

  while (cursor < book.words.length) {
    const id = book.words[cursor].id
    const state = progress.words[id]

    if (!state || state.stage < 1) break

    cursor++
  }

  return { ...progress, cursor }
}
```

这里也再次说明：必须统一「有进度记录」和「真正学过」的定义。

## **12. [P2] 配对组件在单词列表变空时不会清理旧状态**



中

`components/round-match/round-match.js:27-30`



**问题：**

```
observers: {
  words(list) {
    if (list && list.length) this.setup(list)
  }
}
```

当 `words` 从非空变成空数组时，不执行 `setup()`，旧的：

- `leftList`
- `rightList`
- `matched`
- `matchedCount`
- `finished`

都会继续保留。

当前 `study.js` 正常生成的分组通常不会为空，因此不是主流程高概率问题，但组件本身不具备完整的属性变化处理能力。

**建议修复：**

```
observers: {
  words(list) {
    if (list && list.length) {
      this.setup(list)
    } else {
      this.setData({
        leftList: [],
        rightList: [],
        selectedLeft: null,
        matched: {},
        matchedCount: 0,
        errorsMap: {},
        wrongPair: null,
        finished: false
      })
    }
  }
}
```

同时建议校验传入单词 ID 唯一，否则 `matched` 对象和 `matchedCount` 会出现错误。

## **13. [P2]&#x20;**`estimateDays()`**&#x20;没有处理每日新词数为 0**



中

`utils/scheduler.js:115-118`



**问题：**

```
function estimateDays(totalWords, dailyNew) {
  return Math.ceil(totalWords / dailyNew) + TAIL_DAYS
}
```

当 `dailyNew === 0`：

```
Math.ceil(totalWords / 0) // Infinity
```

首页和设置页都会调用该函数：

- `pages/index/index.js:35`
- `pages/settings/settings.js:26`

最终可能出现预计完成时间异常。

**建议修复：**

```
function estimateDays(totalWords, dailyNew) {
  if (dailyNew <= 0) return null

  return Math.ceil(totalWords / dailyNew) + TAIL_DAYS
}
```

同时在 `saveSettings()` 中对 `dailyNew`、`reviewMax` 做范围校验，不能只依赖设置页面控件限制。

## **14. [P2] 认读组件的跟读功能允许重复启动，可能发生音频重叠**



中

`components/round-read/round-read.js:36-59`



**问题：**

普通播放：

```
if (!this.data.word || this.data.playing) return
```

但 `follow()` 没有相同的检查：

```
follow() {
  const w = this.data.word
  if (!w) return

  this.setData({ playing: true })

  audio.speak(w.word, 'slow')
    .then(() => audio.speak(w.word, 'slow'))
}
```

用户连续点击跟读，可能同时启动多个 TTS 请求。

另外，`onPhraseTap()` 也没有检查当前是否正在播放。

**影响：**

- 音频重叠。
- 播放按钮状态不准确。
- 多个播放 Promise 同时执行。
- 用户难以控制当前播放内容。

**建议修复：**

```
follow() {
  if (!this.data.word || this.data.playing) return

  const w = this.data.word

  this.setData({ playing: true })

  audio.speak(w.word, 'slow')
    .then(() => audio.speak(w.word, 'slow'))
    .catch(() => this.setData({ ttsOk: false }))
    .finally(() => this.setData({ playing: false }))
}
```

`onPhraseTap()` 也应该统一播放锁，最好由音频模块管理当前播放实例。

## **15. [P2]&#x20;**`applyResults()`**&#x20;对错误结果缺少数据校验**



中

`utils/scheduler.js:79-95`



**问题：**

```
const { errors } = results[id]

if (errors > 0) {
  // 降级
} else {
  // 升级
}
```

如果某个事件没有提供 `errors`，或者传入了非法值：

```
{ errors: undefined }
```

则：

```
undefined > 0 // false
```

程序会把它当成全对，直接升级 stage。

**建议修复：**

明确约束输入：

```
const errors = Number(results[id].errors)

if (!Number.isInteger(errors) || errors < 0) {
  continue
}
```

另外，`results` 应校验为普通对象，避免异常输入污染进度。

# **二、跨模块问题与设计建议**

以上是可以定位到具体代码的缺陷。另外有几个值得在下一轮重构中处理的问题。

### **A. 轮次状态机应该由父页面统一管理**

目前状态分散在：

| 模块          | 负责状态                       |
| ----------- | -------------------------- |
| round-read  | playing、done、later         |
| round-spell | input、wrong、reveal、success |
| round-match | matched、wrongPair、finished |
| study       | round、idx、groupIdx         |

子组件可以管理动画和交互，但不应该独立决定整个学习流程是否已经完成。

建议明确父子契约：

| 轮次 | 输入        | 输出                     | 父级职责     |
| -- | --------- | ---------------------- | -------- |
| 认读 | word      | done / later           | 调整当前队列   |
| 拼读 | word、pool | result(wordId, errors) | 校验单词并推进  |
| 配对 | words     | done(results)          | 校验组索引并推进 |

所有完成事件都应保证只触发一次。

### **B. 定时器应该统一管理**

目前至少存在以下异步回调：

- round-read：300ms 自动播放。
- round-spell：600ms 错误恢复。
- round-spell：900ms 成功提交。
- round-match：500ms 锁定处理。
- round-match：600ms 完成提交。

这些定时器都没有统一清理机制。

建议：

1. 保存定时器 ID。
2. 新单词进入时取消旧定时器。
3. 组件卸载时清理所有定时器。
4. 回调执行前验证当前单词 ID 和状态。
5. 提交事件使用幂等锁。

这能有效避免异步回调作用于已经切换的单词。

### **C. 每日学习任务缺少中断恢复机制**

`study.js` 只在 `finalize()` 中保存进度：

```
store.saveProgress(nextProgress)
```

如果用户学习到第二轮或第三轮时：

- 退出小程序。
- 微信被系统回收。
- 手机意外关机。
- 页面被销毁。

本次学习结果全部丢失。

建议未来增加一个独立的 session 存储：

```
{
  bookId: 'KET',
  date: '2026-11-25',
  round: 2,
  idx: 5,
  queue: [],
  results: {},
  groupIdx: 0
}
```

恢复时校验词库、日期和 session 版本，避免旧任务污染新任务。

注意：这属于产品可靠性增强，不一定需要在当前版本立即实现。

# **三、建议修复优先级**

## **P0 / P1：建议首先处理**

直接影响学习正确性、流程完整性或用户数据

- 星标单词导致永久漏学（第 1 项）
- 拼读错误状态允许输入（第 2 项）
- 配对组件锁定期间缺少操作保护（第 3 项）
- 拼读重复提交（第 4 项）
- 配对重复完成事件（第 5 项）
- 拼读干扰块无限循环（第 6 项）
- 学习页缺少事件幂等保护（第 7 项）
- mastered 降级状态不一致（第 8 项）
- 每日数据覆盖而非累加（第 9 项）
- 旧版数据迁移归属问题（第 10 项）\
  ## **P2：建议随后处理**
- 游标推进逻辑（第 11 项）
- 配对空列表状态清理（第 12 项）
- 每日新词数为 0 的边界情况（第 13 项）
- 跟读重复播放（第 14 项）
- 调度结果输入校验（第 15 项）\
  ## **后续增强**
- 统一轮次状态机
- 定时器生命周期管理
- 学习 session 中断恢复

# **四、重点测试用例**

建议至少补充下面这些自动化测试。

| 模块        | 测试场景          | 预期结果                   |
| --------- | ------------- | ---------------------- |
| scheduler | stage 0 答对    | stage 1，明日到期           |
| scheduler | stage 5 答对    | stage 6，15 天后到期        |
| scheduler | stage 6 答对    | mastered               |
| scheduler | mastered 单词答错 | 取消 mastered，降至 stage 1 |
| scheduler | 今天未打卡、昨天连续打卡  | 正确计算 streak            |
| store     | 未学习单词加星标      | 仍能进入新词队列               |
| store     | KET 切换 PET    | 两本进度完全独立               |
| store     | 旧版无 bookId    | 正确迁移到原词库               |
| spell     | 错误后 100ms 再输入 | 不允许输入或不被定时器误清除         |
| spell     | 连续点击继续        | 只提交一次                  |
| spell     | 干扰池为空或重复      | 不死循环                   |
| match     | 两个单词错误次数不同    | 只锁定达到阈值的单词             |
| match     | 全部匹配后继续点击     | 不重复提交                  |
| study     | 重复收到同一 wordId | 不重复推进                  |
| study     | 重复收到同一组 done  | 不重复结算                  |
| study     | 当天分两次学习       | 每日统计正确累加               |

# **五、最终评价**

# **整体评价：需要修复后再发布**

**模块划分**

良好

**遗忘曲线**

需要修正

**数据隔离**

存在边界缺陷

**组件状态机**

存在竞态风险

**三轮流程**

缺少幂等保护

**日常统计**

存在覆盖问题

**我的建议：** 不要先做 UI 优化，先修复第 1、2、4、6、7、9 项。这几项最可能在真实用户连续使用过程中暴露问题。

本次审查只覆盖了你提供的 JS 文件，没有提供 WXML、WXSS、app.json 和词库数据，因此还不能确认 `dataset` 绑定、组件事件绑定、页面路由注册、音节数据完整性及不同词库 ID 唯一性。

下一步最有价值的是给 `scheduler.js`、`store.js` 和三个轮次组件补一套自动化回归测试，尤其测试重复点击、快速切词、退出恢复和跨词库迁移。

4m39s · gpt-5.5-pro[browser] · ↑12.07k ↓4.28k ↻0 Δ16.34k
files=7

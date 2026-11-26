WeChat 单词打卡小程序：数据层重构交叉审查报告

建议修复后发布
 静态代码审查

总体结论：重构方向正确，但目前存在一个值得优先处理的高风险问题：cursor 仍然是旧词序中的位置索引，而新词库已经按 level 重新排序。 这可能导致用户跳过尚未学习的单词。

另外，单词 ID 的大小写稳定性、排序比较器的完整性、memo 缓存的可变性，以及测试对新 ID 体系的覆盖都需要加强。

本次结论基于提供的代码和 lexicon 格式约定。由于没有提供 lexicon.js 实际内容、WXML 页面及其他调用方代码，涉及这些部分的结论会明确标注验证边界。
一、发现汇总
#	文件	严重度	问题
1	utils/store.js:84-86	P1	cursor 未随词序重排重新定位
2	data/convert.js:20, 28	P2	ID 大小写敏感，词条大小写变化会丢失进度
3	data/convert.js:53	P2	sort comparator 相等情况返回 1
4	data/convert.js:33-41	P2	memo 缓存存在引用共享和原地修改失效风险
5	utils/store.js:66-90	P2	pruneProgress 对异常 cursor 和历史进度的处理不完整
6	test/check-data.js:17-27	P2	行级数据校验存在健壮性缺陷
7	test/check-data.js:31-50	P2	缺少同级字母排序、ID 跨册一致性等断言
8	test/run-tests.js:144-170	P2	store 测试没有充分覆盖真实 ID 迁移和 cursor 重排
9	utils/scheduler.js:87-114	P3	新 ID 本身兼容，但缺少冒号 ID 的专项回归测试
10	pages/words/words.js:39-68	P3	JS 消费基本兼容，但 gradeName/level 的页面展示尚未验证

下面逐项说明。

二、详细发现
1. [P1] cursor 未根据新词序重新计算，可能永久跳过未学习单词
位置：utils/store.js:84-86
if (p.cursor > book.words.length) {
  p.cursor = book.words.length
  dirty = true
}


这是本次重构中我认为最需要优先修复的问题。
问题分析
旧架构中，cursor 表示当前词书旧顺序中的位置。

新架构中：
- 原有词条被合并。
- 各册重新按 level 升序排列。
- 同级按字母排序。
- 不同词书的词条位置发生变化。
但是 pruneProgress() 只检查 cursor 是否超过新词书长度，并没有验证 cursor 对应的单词是否仍然是原来的单词。

举例：

旧顺序：
0 apple
1 ability
2 about
3 accept
4 achieve
5 across


用户已经学习到 cursor = 4。

重构后：
0 ability
1 apple
2 accept
3 across
4 achieve
5 about


此时 cursor 仍为 4。

scheduler.pickFresh()：

utils/scheduler.js:47-55
let i = progress.cursor

while (out.length < count && i < book.words.length) {
  const w = book.words[i]
  if (!isLearned(progress.words[w.id])) out.push(w)
  i++
}


会从新顺序的第 4 个词开始。

如果前面存在尚未学习的词，这些词可能永远不会进入新词队列。

更严重的是：

advanceCursor() 只会向前推进：
while (
  cursor < book.words.length &&
  isLearned(progress.words[book.words[cursor].id])
) cursor++


它不会回头检查 cursor 之前是否存在未学习单词。
建议修复
重构后，cursor 应当根据新词书和实际学习记录重新计算。

建议增加：
function recalculateCursor(progress, book) {
  let cursor = 0

  while (
    cursor < book.words.length &&
    scheduler.isLearned(progress.words[book.words[cursor].id])
  ) {
    cursor++
  }

  return cursor
}


在 pruneProgress() 完成孤儿记录清理之后执行：
const nextCursor = recalculateCursor(p, book)

if (p.cursor !== nextCursor) {
  p.cursor = nextCursor
  dirty = true
}


这样 cursor 永远指向新顺序中第一个未开始学习的单词。

注意： 星标-only、错题-only 记录仍然不能算已学习，因此必须继续复用 scheduler.isLearned()，不能简单判断 p.words[id] 是否存在。

2. [P2] ID 大小写敏感，词条大小写调整可能导致合法进度丢失
位置：data/convert.js:20, 28
id: 'w:' + r[0],


以及：
tags: r[7] ? r[7].split('|') : [],


问题分析
当前 ID 使用原始单词字符串生成：
w:April
w:april


这两个 ID 不相同。

而 check-data.js:26 实际采用的是不区分大小写的去重策略：
if (seen.has(word.toLowerCase())) bad.push(`${word} 重复`)


说明项目实际上已经将单词视为大小写不敏感的唯一实体。

但进度存储采用大小写敏感的 ID。

可能出现以下情况：

版本 A：
{ id: 'w:April' }


用户学习并保存：
words: {
  'w:April': {
    stage: 3,
    next: '2026-11-28'
  }
}


版本 B：词库编辑时将 April 改为 april。

新 ID：
w:april


执行 prune 后：
valid.has('w:April') === false


原来的合法进度就会被删除。
建议修复
如果产品定义为英文单词不区分大小写，建议统一使用规范化 ID：
id: 'w:' + r[0].toLowerCase()


同时保持：
word: r[0]


这样显示内容仍保留原始大小写。

不过需要注意：如果现有版本已经产生了 w:April 这样的存储记录，直接修改 ID 生成规则还需要增加一次性 ID 迁移。

建议迁移时：
1. 将旧 ID 中的单词部分转为小写。
2. 检查规范化后的 ID 是否发生冲突。
3. 对相同规范化 ID 的记录制定合并策略。
4. 再执行 prune。
不要直接覆盖冲突记录。

3. [P2] sort comparator 不满足完整比较器约定
位置：data/convert.js:53
.sort((a, b) =>
  a.level - b.level ||
  (a.word.toLowerCase() < b.word.toLowerCase() ? -1 : 1)
)


问题分析
这里有一个明确的比较器缺陷。

当两个单词：
- level 相同；
- 转小写后完全相同；
比较结果仍然是 1。

例如：
const a = { level: 3, word: 'April' }
const b = { level: 3, word: 'april' }


结果：
compare(a, b) === 1
compare(b, a) === 1


这违反了比较器应满足的反向比较一致性。

虽然当前 check-data.js 会阻止词库出现这种重复大小写词条，但 buildBook() 本身是一个导出函数，不能依赖外部测试永远保证输入合法。

另外，目前比较器没有定义完全相同时的稳定次序。
建议修复
最小修改：
.sort((a, b) => {
  const levelDiff = a.level - b.level
  if (levelDiff !== 0) return levelDiff

  const aw = a.word.toLowerCase()
  const bw = b.word.toLowerCase()

  if (aw < bw) return -1
  if (aw > bw) return 1
  return 0
})


如果希望大小写不同但规范化后相同的输入也具有确定顺序，可以进一步添加原始字符串作为次级排序条件。

同时建议在 check-data.js 中继续禁止这种重复词条，而不是依靠排序解决重复问题。

4. [P2] expandedOf memo 存在共享引用和原地修改失效风险
位置：data/convert.js:33-41
let _rows = null
let _expanded = null

function expandedOf(rows) {
  if (_rows !== rows) {
    _rows = rows
    _expanded = rows.map(expandRow)
  }
  return _expanded
}


当前设计的正确之处
五个词书都通过：
require('./lexicon')


获取同一个 CommonJS 模块导出的数组。

因此正常加载流程中：
_rows === rows


可以成立。

五本词书共享展开结果，避免重复创建 2819 个标准词条对象。

这个优化方向没有问题。
潜在问题 A：共享对象可被修改
expandedOf() 返回的是同一个对象数组。

例如：
const ket = buildBook(rows, 'KET', meta1)
const pet = buildBook(rows, 'PET', meta2)


虽然 .filter() 创建了两个不同数组，但其中的单词对象仍然是同一批引用。

因此：
ket.words[0].meaning = '修改后的释义'


可能同时改变 PET 对应词条的释义。

当前提供的 words.js 使用：
return {
  ...w,
  starred: !!st.starred,
  wrong: st.wrong || 0
}


是浅拷贝，没有直接修改原词条，因此当前页面没有暴露这个问题。

但不能保证其他页面或未来模块也不会修改。
潜在问题 B：原地修改 rows 不会重新展开
缓存判断只使用数组引用：
if (_rows !== rows)


假设：
rows[0][3] = '新释义'


数组本身的引用没有变化，缓存仍然返回旧释义。
建议修复
建议至少采取以下措施：
- 将 lexicon 定义为只读数据。
- 禁止业务层修改展开后的词条对象。
- 开发测试环境中冻结展开结果。
例如：
function expandedOf(rows) {
  if (_rows !== rows) {
    _rows = rows
    _expanded = rows.map(expandRow)

    if (process.env.NODE_ENV !== 'production') {
      _expanded.forEach(Object.freeze)
      Object.freeze(_expanded)
    }
  }

  return _expanded
}


注意：Object.freeze() 默认是浅冻结，内部的 phrases、tags、syllables 数组仍然可以修改。若要彻底保护，需要递归冻结，或者在展开时创建不可变结构。

此外，当前单缓存只适合正常的单一 lexicon 使用场景。如果将来需要支持多个独立数据源同时构建词书，应当改为按 rows 引用维护缓存，而不是只有 _rows 和 _expanded 两个全局变量。

5. [P2] pruneProgress 对 cursor 边界及异常进度结构处理不足
位置：utils/store.js:66-90
问题 A：只处理 cursor 上界
当前逻辑：
if (p.cursor > book.words.length) {
  p.cursor = book.words.length
}


没有处理：
cursor = -1
cursor = NaN
cursor = Infinity
cursor = 2.5
cursor = "5"


其中负数会造成：
book.words[-1]


返回 undefined。

在 scheduler.pickFresh() 中：
const w = book.words[i]
if (!isLearned(progress.words[w.id])) ...


就可能直接抛出异常。
建议修复
首先进行类型和范围校验：
const cursor = Number.isInteger(p.cursor)
  ? Math.max(0, Math.min(p.cursor, book.words.length))
  : 0


不过结合问题 #1，最终仍然建议重新计算 cursor，而不是只进行边界夹紧。
问题 B：删除未知词书的所有进度
位置：
const book = BOOKS[bookId]

if (!book || !p || typeof p !== 'object') {
  delete all[bookId]
}


这意味着只要某本词书暂时不在 BOOKS 注册表中，其全部进度都会被永久删除。

当前五本词书均已注册，因此不是立即发生的错误。

但未来插件化扩展时：
- 暂时下线某本词书；
- 某版本忘记注册某本词书；
- 数据文件加载失败；
都可能导致该册历史进度被删除。
建议修复
建议区分：
1. 已确认废弃的词书。
2. 当前版本暂时未注册的词书。
对于暂时未注册的词书，保留进度更安全。

可以只清理当前已注册词书中的无效词条，未知 bookId 暂时保留。

6. [P2] check-data.js 的行级校验存在异常数据导致测试脚本崩溃的问题
位置：test/check-data.js:17-27

关键代码：
lexicon.forEach((r, i) => {
  if (!Array.isArray(r) || r.length !== 9) {
    bad.push(`第${i}行字段数 ${r.length}`)
    return
  }
})


问题分析
当某行数据为：
null


或者：
undefined


虽然：
!Array.isArray(r)


成立，但错误信息拼接时仍然访问：
r.length


从而导致测试脚本直接崩溃，而不是输出完整的校验结果。

另外：
if (!(level >= 1 && level <= 12))


不能保证 level 是整数。

例如：
level = 1.5


会通过该校验。
建议修复
if (!Array.isArray(r) || r.length !== 9) {
  bad.push(`第${i}行格式错误`)
  return
}


并加强字段类型检查：
if (typeof word !== 'string' || !word.trim()) {
  bad.push(`第${i}行 word 非法`)
}

if (typeof level !== 'number' ||
    !Number.isInteger(level) ||
    level < 1 ||
    level > 12) {
  bad.push(`${word} level 非法 ${level}`)
}

if (typeof tags !== 'string' || !TAG_RE.test(tags)) {
  bad.push(`${word} tags 非法 ${tags}`)
}


建议额外检查：
- syllables 必须为字符串。
- phonetic、pos、meaning 必须为非空字符串。
- phraseEn、phraseZh 必须同时存在或同时为空（如果业务允许空词组）。
- tags 不允许重复标签。

7. [P2] check-data.js 没有完整验证新排序规则和跨册 ID 一致性
位置：test/check-data.js:31-50

目前测试验证了：
const sorted = b.words.every(
  (w, i) => i === 0 || b.words[i - 1].level <= w.level
)


这只证明 level 升序。

没有证明同级按字母序排列。

因此，即使 buildBook() 的同级排序完全错误，测试仍可能通过。
建议增加的断言
A. 同级字母序
for (let i = 1; i < b.words.length; i++) {
  const prev = b.words[i - 1]
  const curr = b.words[i]

  if (prev.level === curr.level) {
    if (
      prev.word.toLowerCase() >
      curr.word.toLowerCase()
    ) {
      bad.push(`${k} 同级字母序错误：${prev.word} → ${curr.word}`)
    }
  }
}


B. level 类型必须正确
for (const w of b.words) {
  if (
    !Number.isInteger(w.level) ||
    w.level < 1 ||
    w.level > 12
  ) {
    bad.push(`${k} ${w.id} level 非法`)
  }
}


C. 跨词书 ID 一致性

同一个词如果同时属于 KET、PET、PRIMARY，其 ID 必须完全一致。
const globalWords = new Map()

for (const k of Object.keys(books)) {
  for (const w of books[k].words) {
    const old = globalWords.get(w.word.toLowerCase())

    if (old && old !== w.id) {
      bad.push(`${w.word} 跨册 ID 不一致`)
    }

    globalWords.set(w.word.toLowerCase(), w.id)
  }
}


D. tags 与实际词书成员关系双向一致

目前只检查：
if (!w.tags.includes(k))


这可以发现缺少本册标签，但没有验证标签中的其他词书是否真的包含该词。

例如一个词的 tags 是：
KET|PET


但 PET 过滤结果漏掉了这个词，单靠现有单向检查未必能充分发现问题。

建议从 lexicon 出发反向检查每个标签对应的词书成员。

8. [P2] run-tests.js 对新 ID 体系和 prune 行为的覆盖不足
位置：test/run-tests.js:144-170

现有测试已经做得比较好的部分：
- 测试旧单册结构迁移。
- 测试旧序号 ID 被清理。
- 测试多词书进度隔离。
- 测试 KET 是 PET 的子集。
- 测试星标和错题功能。
这些都值得保留。

但对于此次重构的核心风险，测试仍不充分。
问题 A：cursor 测试只验证不变，没有验证重新定位
当前：
ok(store.getProgress().cursor === 5, 'prune 不动有效 cursor')


这恰好会掩盖问题 #1。

cursor 数值在范围内，不代表它仍然指向正确的单词。
问题 B：迁移测试只验证一个 w:ability
storage['wc_progress'] = {
  bookId: 'KET',
  cursor: 5,
  words: {
    'w:ability': {
      stage: 2,
      next: '2026-11-27'
    }
  }
}


这没有验证：
- 大小写变化。
- 词库之间重复词条的 ID 一致性。
- 部分词条仍有效、部分词条失效的混合情况。
- prune 后 cursor 是否正确。
建议新增测试
以下测试尤其重要。

测试 1：cursor 因排序变化重新定位

构造一个旧 cursor 指向 2、新排序后前面出现未学习词的场景。

期望：
cursor === 第一个未学习词的索引


测试 2：cursor 越界和非法值

分别测试：
cursor = -1
cursor = 999999
cursor = NaN
cursor = 1.5


确保初始化后不会让 scheduler 崩溃。

测试 3：混合有效和无效 ID
words: {
  'w:ability': { stage: 2 },
  'w:obsolete': { stage: 3 },
  'w:able': { stage: 1 }
}


期望：
- ability 保留。
- able 保留。
- obsolete 清除。
测试 4：每本词书独立 prune

KET 和 PET 都存在同一单词，但两个词书的其他词不同。

确保 prune 不会错误删除另一册的合法进度。

测试 5：星标-only 不改变 cursor 语义
words: {
  'w:ability': {
    stage: 0,
    starred: true
  }
}


期望 cursor 仍停在该词位置。

测试 6：冒号 ID 的 scheduler 全链路

使用：
'w:apple'
'w:ability'
'w:zoom'


测试：
- pickDue。
- pickFresh。
- applyResults。
- advanceCursor。
确保真实 ID 贯穿整个调度流程。

9. [P3] scheduler.js 对 w:word ID 兼容，但缺少针对真实 ID 的回归测试
位置：utils/scheduler.js:36-43、87-114、121-125

这一部分我没有发现冒号导致的实际代码错误。

例如：
progress.words['w:apple']


是合法的 JavaScript 对象属性访问。

以下代码也没有问题：
const next = {
  bookId: progress.bookId,
  cursor: progress.cursor,
  words: { ...progress.words }
}


以及：
for (const id in results) {
  const r = results[id]
}


冒号在字符串属性名中没有特殊含义。
需要注意的地方
applyResults() 不会检查传入 ID 是否属于当前词书：
next.words[id] = { ... }


因此如果调用方传入错误的 ID，例如：
{
  'w:unknown': { errors: 0 }
}


它也会创建进度。

这不是本次 ID 重构新增的错误，但新 ID 体系值得增加输入约束。

建议在调用 applyResults() 前确保结果来自当前学习队列，或在 store 层校验 ID 是否属于当前词书。

另外，当前测试使用的是：
w0
w1
w2


而非：
w:w0
w:w1
w:w2


因此不能算真正验证了新 ID 体系。

结论：无需为了冒号修改 scheduler 的对象访问方式，增加真实 ID 的回归测试即可。

10. [P3] words.js 的字段消费基本兼容，但 gradeName/level 的 UI 依赖仍需核查
位置：pages/words/words.js:39-68

当前代码：
const list = book.words
  .map((w) => {
    const st = progress.words[w.id] || {}

    return {
      ...w,
      starred: !!st.starred,
      wrong: st.wrong || 0,
      state: st.mastered
        ? 'mastered'
        : st.stage >= 1
          ? 'learning'
          : 'none'
    }
  })


这段代码通过：
...w


保留了新 schema 的字段。

因此以下字段不会因为当前 JS 映射而丢失：
- word
- phonetic
- pos
- meaning
- syllables
- level
- gradeName
- tags
- phrases
- id
没有发现明显的字段消费断裂。
但有两个验证缺口
A. gradeName 是否正确展示

expandRow() 中：
gradeName: GRADE_NAME[level] || ''


映射覆盖 1-12 年级。

目前没有提供 pages/words/words.wxml，无法验证 WXML 是否仍然引用旧字段，例如旧版的 grade、grade 字符串或其他原有分组字段。

建议检查：
pages/words/words.wxml
pages/index/index.wxml
pages/learn/learn.wxml
pages/review/review.wxml


尤其是所有使用 wx:for 渲染单词列表的页面。

B. 搜索和筛选兼容性

当前：
if (kw && !w.word.toLowerCase().includes(kw)
    && !w.meaning.includes(kw)) return false


新 schema 保留 word 和 meaning，因此这部分兼容。

但建议补充：
- 空 meaning 的容错。
- tags 筛选（如果 UI 有词书标签筛选）。
- level 分组显示。
- 不同级别之间的列表顺序。
整体判断：words.js 暂无明确的重构引入型 bug，但页面模板还不能算通过完整审查。

三、重点问题的额外判断
这里单独回答几个容易误判的技术点。
1. PET 包含 KET 的设计是否可靠？
设计逻辑正确：
.filter((w) => w.tags.includes(tag))


如果所有 KET 词都带有 PET 标签，那么：
\[
KET \subseteq PET
\]

现有测试：
books.KET.words.every((w) => petIds.has(w.id))


是正确的集合包含检查。

但还建议检查 lexicon 本身：
for (const r of lexicon) {
  const tags = r[7].split('|')

  if (tags.includes('KET') && !tags.includes('PET')) {
    bad.push(`${r[0]} 有 KET 标签但缺少 PET 标签`)
  }
}


这样可以直接定位数据源中的标签错误，而不只是发现聚合结果不一致。
2. w:word 是否会因为冒号产生对象键问题？
没有发现此类问题
以下都是合法的：
const words = {}

words['w:apple'] = {
  stage: 1
}

const state = words['w:apple']


JSON 序列化也支持：
JSON.stringify(words)


而且前缀 w: 还有一个额外好处：避免 __proto__、constructor 等特殊名称直接成为对象属性名。

因此不建议为了冒号改用 Map 或其他存储结构。

真正需要关注的是 ID 的规范化规则，而不是冒号本身。
3. memo 是否有必要？
有必要，但应该保证数据不可变。

当前五册共享一个 lexicon，展开一次、过滤五次，能够减少重复创建标准词条对象的开销。

建议保留这个设计。

不建议为了消除潜在风险而让每一本词书重新执行：
rows.map(expandRow)


这样会增加重复工作，也会失去共享缓存的收益。

四、建议新增的测试清单
下面是我建议作为本次重构验收标准的测试集合。
重构验收检查表
0/22 已完成



convert.js
[ ] 比较器对称性

April / april 比较结果不能同时为 1


[ ] 同级字母排序

相同 level 必须按单词字母顺序排列


[ ] ID 规范化

大小写变化不能意外产生不同逻辑 ID


[ ] 标签解析

KET|PET|PRIMARY 正确解析为三个标签


[ ] 缓存共享

五册共享展开结果，且业务层无法污染词条


[ ] 缓存更新

原地修改数据的行为有明确约束




store.js
[ ] cursor 重算

词序变化后定位到第一个未学习词


[ ] cursor 下界

负数、NaN、非整数均安全处理


[ ] 孤儿清理

无效 ID 删除，有效 ID 保留


[ ] 大小写迁移

旧 w:April 可按迁移规则处理


[ ] 词书隔离

KET prune 不影响 PET 进度


[ ] 星标语义

stage=0 的星标词不算已学习




scheduler.js
[ ] 冒号 ID 复习

w:apple 能正常进入复习队列


[ ] 冒号 ID 新词

w:apple 能正常进入新词队列


[ ] 冒号 ID 结算

applyResults 正确更新对应属性


[ ] 冒号 ID 游标

advanceCursor 正确识别学习状态




数据和页面
[ ] KET ⊆ PET

每个 KET 词都属于 PET


[ ] 反向标签一致性

lexicon 标签和聚合结果双向一致


[ ] 跨册 ID 一致

同一单词在不同册拥有相同 ID


[ ] level 完整性

所有 level 均为 1-12 的整数


[ ] 字段兼容

WXML 使用的 gradeName/phrases 等字段存在


[ ] 数据异常健壮性

null 行和错误字段不会使校验脚本异常退出



重置检查


五、最终优先级修复列表
建议按照以下顺序实施，而不是同时修改所有模块。
P1
第一优先级：cursor 重算

- 修改 utils/store.js 的 pruneProgress()。
- 清理无效 ID 后，根据新词序重新计算 cursor。
- 使用 scheduler.isLearned()，保持星标-only 语义。
- 增加旧 cursor 与新词序不一致的回归测试。

P2
第二优先级：ID 稳定性

- 明确 ID 是否采用小写规范化。
- 如果采用，增加旧 ID 迁移逻辑。
- 对大小写归一化后的冲突制定处理规则。
- 检查跨册同词 ID 一致性。

P2
第三优先级：排序和缓存

- 修复 comparator 的相等分支。
- 明确 lexicon 和 expanded 结果不可变。
- 增加同级字母排序测试。
- 明确 memo 的缓存失效策略。

P2
第四优先级：数据和存储健壮性

- 完善 cursor 类型检查。
- 避免 prune 误删暂时未注册词书的进度。
- 修复 check-data.js 的异常数据处理。
- 增加 tags 双向一致性检查。

P3
第五优先级：全链路回归

- scheduler 使用真实 w:word ID 测试。
- 检查所有页面 WXML 的字段依赖。
- 检查 session 恢复逻辑是否依赖旧 ID。
- 在微信开发者工具中执行五册切换、学习、复习、生词本和错题本完整流程。

六、最终审查结论
模块	当前评价
lexicon 单一数据源	设计合理
buildBook 聚合	设计合理，比较器需要修复
ID 设计	方向正确，大小写策略需要明确
memo	优化有效，但应保证不可变
pruneProgress	有实际风险，cursor 重算优先
scheduler	与冒号 ID 兼容
多词书隔离	现有实现基本合理
words.js	当前 JS 字段消费基本兼容
check-data.js	已有基础检查，但验收不充分
run-tests.js	覆盖面较好，缺少关键重构回归

我的最终判断：这次重构的架构没有根本性问题，不需要推倒重来。

真正需要警惕的是一个容易被现有测试遗漏的事实：
单词 ID 虽然已经从位置索引改成了内容标识，但 cursor 仍然是位置索引。ID 稳定，并不意味着位置稳定。

这是这次重构最核心的兼容性问题。

建议先修复 cursor 重算，再确定 ID 大小写规范，随后补齐排序和测试。其余问题可以在不改变整体架构的前提下逐步完善。

发布建议：目前不建议直接将本次重构视为通过验收；至少完成 P1 修复和相关回归测试后再发布。

2m34s · gpt-5.5-pro[browser] · ↑15.85k ↓3.61k ↻0 Δ19.46k
files=8

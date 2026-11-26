/** 词库完整性校验（node test/check-data.js）— lexicon 单一真源 + 五册词书 */
const lexicon = require('../data/lexicon')
const books = {
  PRIMARY: require('../data/words-primary'),
  JUNIOR: require('../data/words-junior'),
  SENIOR: require('../data/words-senior'),
  KET: require('../data/words-ket'),
  PET: require('../data/words-pet')
}

// 单词真源行数与各册词数快照（增删词后同步更新此表）
const EXPECT = { LEXICON: 4300, PRIMARY: 917, JUNIOR: 1394, SENIOR: 1432, KET: 1542, PET: 2705 }
const TAG_RE = /^(PRIMARY|JUNIOR|SENIOR|KET|PET)(\|(PRIMARY|JUNIOR|SENIOR|KET|PET))*$/

const bad = []

// 1) lexicon 行级校验（格式 / 类型 / 音节拼回 / tags / level / 去重 / KET→PET 标签）
const seen = new Map() // lowerWord -> id（跨册 id 一致性用）
lexicon.forEach((r, i) => {
  if (!Array.isArray(r) || r.length !== 9) { bad.push(`第${i}行格式错误（非 9 字段数组）`); return }
  const [word, ph, pos, mean, syl, en, zh, tags, level] = r
  const id = 'w:' + String(word).toLowerCase()
  if (typeof word !== 'string' || !word.trim()) bad.push(`第${i}行 word 非法`)
  if (typeof ph !== 'string' || !ph || typeof pos !== 'string' || !pos || typeof mean !== 'string' || !mean) {
    bad.push(`${word} 音标/词性/释义缺失`)
  }
  if (typeof en !== 'string' || !en || typeof zh !== 'string' || !zh) bad.push(`${word} 例句缺失`)
  // 音节拼回：连字符词（check-in / T-shirt）的音节块不含连字符，与 round-spell.check() 同口径
  const flat = typeof syl === 'string' ? syl.split('-').join('') : ''
  if (typeof syl !== 'string' || (syl && flat !== word && flat !== word.replace(/-/g, ''))) {
    bad.push(`${word} 音节拼不回`)
  }
  // 每个词必须至少属于一本词书（无归属词不入库）
  if (typeof tags !== 'string' || !tags || !TAG_RE.test(tags)) bad.push(`${word} tags 非法 ${tags}`)
  if (!Number.isInteger(level) || level < 1 || level > 12) bad.push(`${word} level 非法 ${level}`)
  if (seen.has(word.toLowerCase())) bad.push(`${word} 重复`)
  seen.set(word.toLowerCase(), id)
  if (tags && tags.split('|').includes('KET') && !tags.split('|').includes('PET')) {
    bad.push(`${word} 带 KET 标签但缺 PET（B1 ⊃ A2）`)
  }
})
if (lexicon.length !== EXPECT.LEXICON) bad.push(`lexicon 词数 ${lexicon.length} ≠ 预期 ${EXPECT.LEXICON}`)

// 2) 词书级校验：词数 / id 唯一且规范 / level 升序且同级字母序 / 词带本册标签 / 与 lexicon 双向一致
for (const k of Object.keys(books)) {
  const b = books[k]
  if (b.words.length !== EXPECT[k]) bad.push(`${k} 词数 ${b.words.length} ≠ 预期 ${EXPECT[k]}`)
  const ids = new Set()
  for (const w of b.words) {
    if (ids.has(w.id)) bad.push(`${k} ${w.id} 重复`)
    ids.add(w.id)
    if (w.id !== 'w:' + w.word.toLowerCase()) bad.push(`${w.id} id 未按小写规范`)
    const flat = w.syllables.join('')
    if (flat !== w.word && flat !== w.word.replace(/-/g, '')) bad.push(`${w.id} 音节拼不回`)
    if (w.phrases.length !== 1) bad.push(`${w.id} 词组数 ${w.phrases.length}`)
    if (!w.tags.includes(k)) bad.push(`${w.id} 缺 ${k} 标签`)
    if (!Number.isInteger(w.level) || w.level < 1 || w.level > 12) bad.push(`${w.id} level 非法`)
  }
  const sorted = b.words.every((w, i) => i === 0 || b.words[i - 1].level <= w.level)
  if (!sorted) bad.push(`${k} 未按 level 升序`)
  const alpha = b.words.every((w, i) => {
    if (i === 0 || b.words[i - 1].level !== w.level) return true
    return b.words[i - 1].word.toLowerCase() <= w.word.toLowerCase()
  })
  if (!alpha) bad.push(`${k} 同级未按字母序`)
  // 双向一致：词书 id 集合 == lexicon 中带本册标签的行集合
  const expectIds = new Set(lexicon.filter((r) => Array.isArray(r) && r[7] && r[7].split('|').includes(k)).map((r) => 'w:' + String(r[0]).toLowerCase()))
  if (expectIds.size !== ids.size || ![...expectIds].every((x) => ids.has(x))) {
    bad.push(`${k} 聚合结果与 lexicon 标签不一致（期望 ${expectIds.size} 实得 ${ids.size}）`)
  }
}

// 3) 剑桥体系包含关系：PET ⊇ KET（B1 ⊃ A2）
const petIds = new Set(books.PET.words.map((w) => w.id))
if (!books.KET.words.every((w) => petIds.has(w.id))) bad.push('KET 未全量包含于 PET')

// 4) 跨册 id 一致：同一小写词在各册 id 相同（小写规范保证，校验兜底）
const globalIds = new Map()
for (const k of Object.keys(books)) {
  for (const w of books[k].words) {
    const key = w.word.toLowerCase()
    if (globalIds.has(key) && globalIds.get(key) !== w.id) bad.push(`${w.word} 跨册 id 不一致`)
    globalIds.set(key, w.id)
  }
}

console.log(`lexicon ${lexicon.length} 词；` + Object.keys(books).map((k) => `${k} ${books[k].words.length}`).join(' / '))
console.log('problems', bad.length)
if (bad.length) {
  console.log(bad.slice(0, 10))
  process.exit(1)
}

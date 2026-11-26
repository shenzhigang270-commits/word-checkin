/** 临时脚本：官方词表对齐——KET/PET 严格按剑桥官方表打标，合并 562 新词，重建 lexicon.js */
const fs = require('fs')
const path = require('path')
const ROOT = __dirname

// 官方剑桥词表（A2 Key 2025 update / B1 Preliminary 官方版）
const ALIAS = { unlikey: 'unlikely' } // 官方 PDF 中的拼写笔误
const readSet = f => new Set(fs.readFileSync(path.join(ROOT, '..', 'tmp-pdf', f), 'utf8')
  .split(/\r?\n/).filter(Boolean).map(w => ALIAS[w] || w))
const KET = readSet('ket-words.txt') // 1542
const PET = readSet('pet-words.txt') // 2561
const PET_ALL = new Set([...PET, ...KET]) // PET ⊇ KET（B1 ⊃ A2 产品语义）

// 课标表（学段判定）
const CURR = new Set(fs.readFileSync(path.join(ROOT, 'tmp-curriculum.txt'), 'utf8').split(/\r?\n/).filter(Boolean))

// 词频表（level 分档）
const freq = fs.readFileSync(path.join(ROOT, 'tmp-freq.txt'), 'utf8').toLowerCase().split(/\r?\n/).filter(Boolean)
const RANK = new Map(freq.map((w, i) => [w, i + 1]))

// 1. 现有词
const old = require(path.join(ROOT, 'data', 'lexicon.js'))
const map = new Map()
for (const r of old) {
  map.set(String(r[0]).toLowerCase(), {
    word: r[0], ph: r[1], pos: r[2], mean: r[3], syl: r[4], en: r[5], zh: r[6],
    tags: new Set(r[7] ? r[7].split('|') : []), level: r[8]
  })
}

// 2. 合并 5 批剑桥新增词
const problems = []
let added = 0
for (let b = 1; b <= 6; b++) {
  const lines = fs.readFileSync(path.join(ROOT, 'tmp-cam-b' + b + '.txt'), 'utf8')
    .split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  for (const line of lines) {
    const p = line.split('|').map(s => s.trim())
    if (p.length !== 8) { problems.push('字段数 ' + p[0]); continue }
    const [w, ph, pos, mean, syl, en, zh, src] = p
    const key = w.toLowerCase()
    if (map.has(key)) { problems.push('重复 ' + w); continue }
    // 与 round-spell.check() 口径一致：连字符词的音节块不含连字符，允许与去连字符词形比对
    const flat = syl.split('-').join('')
    if (flat !== w && flat !== w.replace(/-/g, '')) { problems.push('音节 ' + w + ' -> ' + syl); continue }
    if (!/^\/.+\/$/.test(ph)) { problems.push('音标 ' + w); continue }
    if (/[\u4e00-\u9fa5]/.test(en) || !/[\u4e00-\u9fa5]/.test(zh)) { problems.push('例句 ' + w); continue }
    const tags = new Set()
    if (CURR.has(key)) tags.add('JUNIOR') // 课标内 → 初中学段（参与 7-9 频率分档）
    map.set(key, { word: w, ph, pos, mean, syl, en, zh, tags, level: src === 'K' ? 6 : 9, cam: src })
    added++
  }
}

// 3. KET/PET 官方打标（严格对齐：不在官方表的摘除）
let removedK = 0, removedP = 0
for (const e of map.values()) {
  const k = e.word.toLowerCase()
  const hasK = e.tags.has('KET'), hasP = e.tags.has('PET')
  if (!KET.has(k) && hasK) { e.tags.delete('KET'); removedK++ }
  if (!PET_ALL.has(k) && hasP) { e.tags.delete('PET'); removedP++ }
  if (KET.has(k)) e.tags.add('KET')
  if (PET_ALL.has(k)) e.tags.add('PET')
}

// 4. level 分档：PRIMARY 不动；JUNIOR/SENIOR 频率三等分；纯剑桥词保持 6/9 默认
const byRank = (a, b) => {
  const ra = RANK.get(a.word.toLowerCase()) || Infinity
  const rb = RANK.get(b.word.toLowerCase()) || Infinity
  if (ra !== rb) return ra - rb
  return a.word.toLowerCase() < b.word.toLowerCase() ? -1 : 1
}
const juniors = [...map.values()].filter(e => e.tags.has('JUNIOR')).sort(byRank)
const seniors = [...map.values()].filter(e => e.tags.has('SENIOR')).sort(byRank)
juniors.forEach((e, i) => { e.level = i < juniors.length / 3 ? 7 : i < juniors.length * 2 / 3 ? 8 : 9 })
seniors.forEach((e, i) => { e.level = i < seniors.length / 3 ? 10 : i < seniors.length * 2 / 3 ? 11 : 12 })

// 5. 序列化
// 无归属词（tags 为空，不进任一词书）不入库：词库只保留有册别的词
const dropped = [...map.values()].filter(e => e.tags.size === 0)
const list = [...map.values()].filter(e => e.tags.size > 0).sort((a, b) =>
  a.level - b.level || (a.word.toLowerCase() < b.word.toLowerCase() ? -1 : 1))
const q = s => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"
const body = list.map(e =>
  '  [' + [e.word, e.ph, e.pos, e.mean, e.syl, e.en, e.zh].map(q).join(', ') +
  ", '" + [...e.tags].sort().join('|') + "', " + e.level + ']').join(',\n')
const header = `/**
 * lexicon.js —— 全站唯一单词真源（single source of truth）
 * 紧凑行格式（9 字段）：
 *   [ word, phonetic, pos, meaning, syllables(连字符分隔), phraseEn, phraseZh, tags, level ]
 *   连字符词（check-in / T-shirt）：音节块不含连字符，syllables 拼回 == word 去连字符
 *   tags: 所属词书，| 分隔（PRIMARY | JUNIOR | SENIOR | KET | PET），一个词可属多本
 *   KET/PET: 严格对齐剑桥官方词表（A2 Key Vocabulary List 2025 update、B1 Preliminary
 *            Vocabulary List）；B1 ⊃ A2，故 KET 词同时属于 PET 册
 *   level: 1-12。PRIMARY 保持教材序；JUNIOR/SENIOR 按词频三等分（高频→低年级）；
 *          纯剑桥词（不在课标内）默认 KET=6 / PET=9
 *   同词多学段：字段取最高学段版本，level 取最早年级，tags 取并集
 * 词书定义见 words-*.js（按 tag 过滤 + level 排序）；增删改词只改本文件
 */
module.exports = [
`
fs.writeFileSync(path.join(ROOT, 'data', 'lexicon.js'), header + body + '\n]\n', 'utf8')

// ---- 统计 ----
const tagCount = {}
for (const e of list) for (const t of e.tags) tagCount[t] = (tagCount[t] || 0) + 1
const camOnly = list.filter(e => e.cam && !e.tags.has('JUNIOR') && !e.tags.has('SENIOR') && !e.tags.has('PRIMARY'))
console.log('总词数', list.length, '新增', added, '摘除K', removedK, '摘除P', removedP)
console.log('各书词数', JSON.stringify(tagCount))
console.log('纯剑桥词（无学段 tag）', camOnly.length)
const lv = {}
list.forEach(e => { lv[e.level] = (lv[e.level] || 0) + 1 })
console.log('level 分布', JSON.stringify(lv))
console.log('无归属词剔除', dropped.length, dropped.map(e => e.word).join(', '))
console.log('problems', problems.length, problems.slice(0, 10).join(' | '))

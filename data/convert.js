/**
 * convert.js — 词库紧凑行 → 标准 schema 转换器
 * 数据源：lexicon.js（全站唯一单词真源，一个词只存一份）
 * 紧凑行格式（9 字段，节省体积）：
 *   [ word, phonetic, pos, meaning, syllables(连字符分隔), phraseEn, phraseZh, tags, level ]
 * 约定：syllables.split('-').join('') === word.replace(/-/g, '')（连字符词的音节块不含连字符）
 *       tags 用 | 分隔，一个词可属多本词书（如 KET|PET|PRIMARY）
 *       level = 最早学习年级 1-12，词书内按 level 升序排列（从头往尾刷）
 */
const GRADE_NAME = {
  1: '一年级', 2: '二年级', 3: '三年级', 4: '四年级', 5: '五年级', 6: '六年级',
  7: '七年级', 8: '八年级', 9: '九年级', 10: '高一', 11: '高二', 12: '高三'
}

function expandRow(r) {
  const phrases = []
  if (r[5]) phrases.push({ en: r[5], zh: r[6] })
  const level = r[8] || 0
  return {
    // id 用小写规范：词条大小写调整（April→april）不会换 id、丢进度；显示仍用原大小写
    id: 'w:' + String(r[0]).toLowerCase(),
    word: r[0],
    phonetic: r[1],
    pos: r[2],
    meaning: r[3],
    syllables: r[4] ? r[4].split('-') : [r[0]],
    level,
    // 年级标签：仅学段词（小学/初中/高中册）显示；纯剑桥词的 level 是词书分层（KET=6/PET=9），不是年级，不标
    gradeName: (r[7] || '').split('|').some((t) => t === 'PRIMARY' || t === 'JUNIOR' || t === 'SENIOR')
      ? (GRADE_NAME[level] || '')
      : '',
    tags: r[7] ? r[7].split('|') : [],
    phrases
  }
}

// 同一份 lexicon 只展开一次（五个词书聚合器共享）
// 展开结果浅冻结为只读：五册共享同一批词条对象，禁止业务层原地改词污染他册
let _rows = null
let _expanded = null
function expandedOf(rows) {
  if (_rows !== rows) {
    _rows = rows
    _expanded = rows.map(expandRow)
    _expanded.forEach(Object.freeze)
    Object.freeze(_expanded)
  }
  return _expanded
}

/**
 * 构建一本词书：按 tag 过滤，level 升序（1→12 年级从头往尾刷），同级按字母序
 * @param rows  lexicon 紧凑行数组
 * @param tag   词书标签（PRIMARY / JUNIOR / SENIOR / KET / PET）
 * @param meta  { bookId, name, version }
 */
function buildBook(rows, tag, meta) {
  const words = expandedOf(rows)
    .filter((w) => w.tags.includes(tag))
    .sort((a, b) => {
      const d = a.level - b.level
      if (d) return d
      const aw = a.word.toLowerCase()
      const bw = b.word.toLowerCase()
      return aw < bw ? -1 : aw > bw ? 1 : 0
    })
  return { ...meta, words }
}

module.exports = { expandRow, buildBook }

/**
 * SENIOR（高中核心词）词书 = lexicon 中 tags 含 SENIOR 的词
 * 按 level 10→12 排序（g10/g11/g12 原为字母切分而非难度分档，同级内按字母序）
 */
const { buildBook } = require('./convert')
const rows = require('./lexicon')

module.exports = buildBook(rows, 'SENIOR', {
  bookId: 'SENIOR',
  name: '高中核心词（10-12 年级）',
  version: '2026.11-v3'
})

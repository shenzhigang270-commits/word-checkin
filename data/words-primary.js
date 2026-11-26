/**
 * PRIMARY（小学核心词）词书 = lexicon 中 tags 含 PRIMARY 的词
 * 按 level 1→6（一年级 → 六年级）排序，从头往尾刷
 */
const { buildBook } = require('./convert')
const rows = require('./lexicon')

module.exports = buildBook(rows, 'PRIMARY', {
  bookId: 'PRIMARY',
  name: '小学核心词（1-6 年级）',
  version: '2026.11-v3'
})

/**
 * JUNIOR（初中核心词）词书 = lexicon 中 tags 含 JUNIOR 的词
 * 按 level 7→9（七年级 → 九年级）排序，从头往尾刷
 */
const { buildBook } = require('./convert')
const rows = require('./lexicon')

module.exports = buildBook(rows, 'JUNIOR', {
  bookId: 'JUNIOR',
  name: '初中核心词（7-9 年级）',
  version: '2026.11-v3'
})

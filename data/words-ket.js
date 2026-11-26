/**
 * KET 词书 = lexicon 中 tags 含 KET 的词（CEFR A2，默认按小学高段 level 排序）
 */
const { buildBook } = require('./convert')
const rows = require('./lexicon')

module.exports = buildBook(rows, 'KET', {
  bookId: 'KET',
  name: 'KET 核心词',
  version: '2026.11-v3'
})

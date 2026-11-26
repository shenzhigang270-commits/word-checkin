/**
 * PET 词书 = lexicon 中 tags 含 PET 的词
 * 剑桥体系 B1 ⊃ A2：KET 的词同时带 PET 标签，故 PET 词书天然包含 KET 全量（优先学）
 */
const { buildBook } = require('./convert')
const rows = require('./lexicon')

module.exports = buildBook(rows, 'PET', {
  bookId: 'PET',
  name: 'PET（含 KET 基础）',
  version: '2026.11-v3'
})

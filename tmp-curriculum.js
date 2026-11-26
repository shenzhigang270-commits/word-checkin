/** 临时：从已下载的课标页面提取词表 + 生成剑桥缺词批次清单 */
const fs = require('fs')
const path = require('path')
const ROOT = __dirname

// 1. 课标表（学段判定用）
const h = fs.readFileSync(path.join(ROOT, 'tmp-vocab.html'), 'utf8')
const tb = h.slice(h.indexOf('<tbody'))
const cells = [...tb.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim())
const rawWords = []
for (let i = 0; i < cells.length; i += 2) {
  const raw = cells[i]
  if (!raw) continue
  raw.split(/[\/，,、]/).map(s => s.trim()).filter(Boolean).forEach(w => rawWords.push(w))
}
const norm = []
for (let w of rawWords) {
  w = w.replace(/’/g, "'")
  const m = w.match(/^([a-z\-]+)\s*\((.*)\)$/)
  if (m) {
    norm.push(m[1])
    // 括号变体仅收完整单词（≥3 字母），避免 among(st)/backward(s) 拆出 st/s 噪音
    m[2].replace(/[=|]/g, ' ').split(/\s+/).filter(x => /^[a-z\-]{3,}$/.test(x)).forEach(x => norm.push(x))
  } else norm.push(w)
}
const curriculum = [...new Set(norm)].filter(w => /^[a-zA-Z][a-zA-Z'-]*$/.test(w)).map(w => w.toLowerCase()).sort()
fs.writeFileSync(path.join(ROOT, 'tmp-curriculum.txt'), curriculum.join('\n'), 'utf8')
console.log('课标表', curriculum.length, '词')

// 2. 剑桥缺词（官方表中不在 lexicon 的）
const K = new Set(fs.readFileSync(path.join(ROOT, '..', 'tmp-pdf', 'ket-words.txt'), 'utf8').split(/\r?\n/))
const P = new Set(fs.readFileSync(path.join(ROOT, '..', 'tmp-pdf', 'pet-words.txt'), 'utf8').split(/\r?\n/))
const lex = require(path.join(ROOT, 'data', 'lexicon.js'))
const L = new Set(lex.map(r => String(r[0]).toLowerCase()))
const miss = []
for (const w of K) if (!L.has(w)) miss.push([w, 'K'])
for (const w of P) if (!L.has(w) && !K.has(w)) miss.push([w, 'P'])
miss.sort((a, b) => a[0] < b[0] ? -1 : 1)
console.log('剑桥缺词总数', miss.length, '（KET', miss.filter(x => x[1] === 'K').length, 'PET-only', miss.filter(x => x[1] === 'P').length, '）')

// 3. 分 5 批输出（含来源标记 K/P）
const per = Math.ceil(miss.length / 5)
for (let b = 0; b < 5; b++) {
  const part = miss.slice(b * per, (b + 1) * per)
  fs.writeFileSync(path.join(ROOT, 'tmp-cam-b' + (b + 1) + '-list.txt'),
    part.map(x => x[0] + ' ' + x[1]).join('\n'), 'utf8')
  console.log('批' + (b + 1), part.length, '词:', part.slice(0, 8).map(x => x[0]).join(' '), '...')
}

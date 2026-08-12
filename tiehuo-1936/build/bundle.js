// =====================================================================
// build/bundle.js — 把 src/*.js + data 拼进 index.template.html → index.html
// 运行: node build/bundle.js
// =====================================================================
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

const template = read('index.template.html');
const dataJs = read('src/data.js');
const modules = ['src/config.js', 'src/main.js', 'src/war.js', 'src/combat.js', 'src/ai.js', 'src/events.js', 'src/ui.js', 'src/tutorial.js']
  .map(f => read(f))
  .join('\n\n');

const html = template
  .replace('/*__DATA__*/', dataJs)
  .replace('/*__MODULES__*/', modules);

fs.writeFileSync(path.join(ROOT, 'index.html'), html, 'utf8');
const kb = (html.length / 1024).toFixed(1);
console.log(`index.html 生成: ${kb} KB`);

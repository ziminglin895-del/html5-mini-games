// =====================================================================
// src/ui.js — 渲染（Canvas 地图）/ 面板 / 弹窗 / 开始页 / 装配
// Stage 3 重写：4 线生产预算 + 战线分兵/姿态 + 有限和平 + 弹窗冻结
// =====================================================================

// ======== 国旗 Emoji（key 必须与 data.js 真实国家 key 一致，否则不显示） ========
const FLAGS = {
  '276': '🇩🇪', 'fra': '🇫🇷', '826': '🇬🇧', 'ita': '🇮🇹', 'sov': '🇷🇺', '616': '🇵🇱',
  '840': '🇺🇸', 'jap': '🇯🇵', '156': '🇨🇳', '124': '🇨🇦', '036': '🇦🇺', 'bri': '🇮🇳',
  '360': '🇮🇩', '076': '🇧🇷', '484': '🇲🇽', '032': '🇦🇷', '040': '🇦🇹', '056': '🇧🇪',
  '100': '🇧🇬', 'cze': '🇨🇿', '208': '🇩🇰', '233': '🇪🇪', '246': '🇫🇮', '300': '🇬🇷',
  '348': '🇭🇺', '352': '🇮🇸', '372': '🇮🇪', '428': '🇱🇻', '440': '🇱🇹', '442': '🇱🇺',
  '528': '🇳🇱', '578': '🇳🇴', '620': '🇵🇹', '642': '🇷🇴', 'yug': '🇷🇸', 'spa': '🇪🇸',
  '752': '🇸🇪', '756': '🇨🇭', '792': '🇹🇷', '008': '🇦🇱', '818': '🇪🇬', 'sud': '🇸🇩',
  '231': '🇪🇹', '710': '🇿🇦', '682': '🇸🇦', '364': '🇮🇷', '368': '🇮🇶', '004': '🇦🇫',
  '496': '🇲🇳', '608': '🇵🇭', '458': '🇲🇾', '554': '🇳🇿', '192': '🇨🇺', '862': '🇻🇪',
  '170': '🇨🇴', '604': '🇵🇪', '152': '🇨🇱', '858': '🇺🇾', '214': '🇩🇴', '388': '🇯🇲',
  '764': '🇹🇭', 'fii': '🇻🇳', 'pal': '🇵🇸', 'syr': '🇸🇾', '148': '🇹🇩', '562': '🇳🇪',
  '566': '🇳🇬', '686': '🇸🇳', '404': '🇰🇪', '024': '🇦🇴', '508': '🇲🇿', '288': '🇬🇭',
  '120': '🇨🇲', '180': '🇨🇩', '384': '🇨🇮', '630': '🇵🇷', '706': '🇸🇴', '450': '🇲🇬',
  '600': '🇵🇾', '218': '🇪🇨', '332': '🇭🇹', '340': '🇭🇳', '222': '🇸🇻', '084': '🇧🇿',
  '328': '🇬🇾', '740': '🇸🇷', '716': '🇿🇼', '072': '🇧🇼', '516': '🇳🇦', '768': '🇹🇬',
  '894': '🇿🇲', '454': '🇲🇼', '748': '🇸🇿', '108': '🇧🇮', '800': '🇺🇬', '646': '🇷🇼',
  '780': '🇹🇹', '262': '🇩🇯', '512': '🇴🇲', '414': '🇰🇼', '634': '🇶🇦', '784': '🇦🇪',
  '196': '🇨🇾', '548': '🇻🇺', '090': '🇸🇧', '626': '🇹🇱', '096': '🇧🇳', '598': '🇵🇬',
  '242': '🇫🇯', '834': '🇹🇿', '320': '🇬🇹', '558': '🇳🇮', '591': '🇵🇦', '188': '🇨🇷',
  '068': '🇧🇴', '426': '🇱🇸', '064': '🇧🇹', '524': '🇳🇵', '466': '🇲🇱', '478': '🇲🇷',
  '204': '🇧🇯', '324': '🇬🇳', '624': '🇬🇼', '430': '🇱🇷', '694': '🇸🇱', '854': '🇧🇫',
  '140': '🇨🇫', '178': '🇨🇬', '266': '🇬🇦', '226': '🇬🇶', '270': '🇬🇲', '887': '🇾🇪',
};

const ideoName = i => ({ demo: '民主', comm: '共产', fasc: '法西斯' }[i] || i);
const flagOf = k => FLAGS[k] || '';
// 人口单位是「百万」，转成可读的中文量纲（<1 亿显示万，≥1 亿显示亿）
const fmtPop = p => p < 100 ? Math.floor(p * 100) + ' 万' : (p / 100).toFixed(1).replace(/\.0$/, '') + ' 亿';
// 国家名静态映射：亡国后 S.countries 已移除，目标列表/宿敌仍要显示名字而非内部编号
const NAME_OF = {};
for (const d of WORLD_DATA.countries) NAME_OF[d.key] = d.name;

// ======== 胜算分档 ========
// 大优/占优/五五开/劣势/大劣（按战力比对 C.ODDS 阈值）
const ODDS_META = [['大优', '#8fca6a'], ['占优', '#8fca6a'], ['五五开', '#e8c66a'], ['劣势', '#e8805a'], ['大劣', '#c0392b']];
const oddsOf = ratio => {
  for (let i = 0; i < C.ODDS.length; i++) if (ratio >= C.ODDS[i]) return { t: ODDS_META[i][0], col: ODDS_META[i][1] };
  return { t: '大劣', col: '#c0392b' };
};

// ======== 生产预算优先级（硬和 = 1：拉高一条，按此顺序被动让位） ========
// 先扣科研，最后扣造师（造师是「保底线」）；释放的额度反向回流到最保底的线
const PLAN_ORDER = ['res', 'resv', 'fact', 'div'];

// ======== 战线姿态字典 ========
const POSTURES = [
  { k: 'attack', label: '⚔ 攻', tip: '进攻：全力推进，但补给与兵力消耗大' },
  { k: 'hold', label: '⏸ 待', tip: '待机：缓慢推进维持战线，战备缓慢恢复' },
  { k: 'defend', label: '🛡 守', tip: '守势：守住基本不推，防守加成，战备较快恢复' },
  { k: 'retreat', label: '🏳 退', tip: '撤退：强制回撤让地，保全兵力，战备恢复最快' },
];
const POSTURE_TIP = {
  attack: '⚔ 进攻姿态：全力推进，但烧补给耗兵力',
  hold: '⏸ 待机姿态：缓慢推进维持战线，战备缓慢恢复',
  defend: '🛡 守势姿态：守住基本不推进，防守加成，战备较快恢复',
  retreat: '🏳 撤退姿态：强制回撤让地（即使占优也退），保全兵力，战备恢复最快',
};

// ======== 吞并者查找（目标列表：已被他国吞并时显示吞并者名） ========
function conquerorOf(key) {
  for (const c of S.countries.values()) if (c.alive && (c.conquered || []).includes(key)) return c;
  return null;
}

// ======== 宣战按钮 ========
// 合法性用 G.mayDeclare（邻接/休战/战争数）；不可打时禁用并给灰字原因
function declareBtn(t) {
  const P = S.countries.get(S.player);
  if (!P || P.key === t.key) return '';
  const reasons = [];
  if (!P.neigh.includes(t.key)) reasons.push('不邻接');
  if (warsOf(t.key).some(w => w.a === S.player || w.b === S.player)) reasons.push('已在交战中');
  // 休战：全局（吞并后）+ per-pair（有限和平/白和只挡这一对对手）
  const pTr = Math.max(P.truceUntil || 0, (P.truce || {})[t.key] || 0);
  const tTr = Math.max(t.truceUntil || 0, (t.truce || {})[P.key] || 0);
  if (S.day < pTr) reasons.push('我方休战 · 剩 ' + (pTr - S.day) + ' 天');
  if (S.day < tTr) reasons.push('对方休战 · 剩 ' + (tTr - S.day) + ' 天');
  if (warsOf(S.player).length >= C.PLAYER_WAR_CAP) reasons.push('战争已达上限');
  const canW = reasons.length === 0 && G.mayDeclare(S.player, t.key);
  const ratio = G.powerOf(t) > 0 ? G.powerOf(P) / G.powerOf(t) : 9;
  const o = oddsOf(ratio);
  const row = `<div class="btnRow" style="flex-wrap:nowrap"><button class="actionBtn warn" style="flex:3"${canW ? '' : ' disabled'} onclick="G.doDeclare('${t.key}')">⚔ 打 ${flagOf(t.key)} ${t.name}</button><span style="flex:1;text-align:right;font-size:11px;align-self:center;color:${o.col}">${o.t} · ${Math.floor(t.army)} 师</span></div>`;
  const hint = canW ? '' : `<div style="font-size:11px;color:#7a8396;margin:2px 0 8px">⛔ ${reasons.join(' · ')}</div>`;
  return row + hint;
}

// ======== 投影与绘制 ========
const map = $('map'), ctx = map.getContext('2d');
const hit = document.createElement('canvas'), hctx = hit.getContext('2d', { willReadFrequently: true });
let W = 0, H = 0, SCALE = 0, OX = 0, OY = 0;
const proj = (lon, lat) => [OX + (lon + 180) * SCALE, OY + (90 - lat) * SCALE];

function pathCountry(c, g) {
  g.beginPath();
  for (const poly of c.polys) {
    for (const ring of poly) {
      let prevLon = null, started = false;
      for (const [lon, lat] of ring) {
        const [x, y] = proj(lon, lat);
        if (!started) { g.moveTo(x, y); started = true; }
        // 跨 antimeridian（日界线）→ 断开路径，避免画出一条横贯全图的长线
        else if (prevLon !== null && Math.abs(lon - prevLon) > 180) { g.closePath(); g.moveTo(x, y); }
        else g.lineTo(x, y);
        prevLon = lon;
      }
      g.closePath();
    }
  }
}

// 绘制单个国家（填充 + 边框）
function drawCountry(c) {
  const col = c.isPlayer ? '#d9bd5f' : (IDEO_COLOR[c.ideo] || IDEO_COLOR.demo);
  ctx.fillStyle = col;
  pathCountry(c, ctx);
  ctx.fill('evenodd');
  ctx.strokeStyle = LINE_COLOR;
  ctx.lineWidth = 0.6;
  ctx.stroke();
}

// ======== 点击命中：离屏画布按国家索引填色 ========
function buildHit() {
  if (hit.width !== map.width) { hit.width = map.width; hit.height = map.height; }
  hctx.fillStyle = '#000'; hctx.fillRect(0, 0, hit.width, hit.height);
  const palette = {};
  let i = 1;   // 从 1 开始：索引 0 的 rgb(0,0,0) 留给海洋背景（命中检测返回 null）
  for (const c of S.countries.values()) {
    if (!c.alive) continue;
    const col = `rgb(${i >> 16 & 255},${i >> 8 & 255},${i & 255})`;
    palette[col] = c.key;
    hctx.fillStyle = col;
    pathCountry(c, hctx);
    hctx.fill('evenodd');
    i++;
  }
  S.hitPalette = palette;
  S.hitDirty = false;
}
function countryAtPx(px, py) {
  if (S.hitDirty) buildHit();
  if (px < 0 || py < 0 || px >= hit.width || py >= hit.height) return null;
  const d = hctx.getImageData(px, py, 1, 1).data;
  return S.hitPalette[`rgb(${d[0]},${d[1]},${d[2]})`] || null;
}

// ======== 主渲染 ========
G.render = function () {
  const cw = map.clientWidth, ch = map.clientHeight;
  if (cw === 0 || ch === 0) return;
  if (map.width !== cw || map.height !== ch) { map.width = cw; map.height = ch; S.hitDirty = true; }
  W = cw; H = ch;
  SCALE = Math.min(W / 360, H / 180);
  OX = (W - 360 * SCALE) / 2;
  OY = (H - 180 * SCALE) / 2;

  ctx.fillStyle = OCEAN;
  ctx.fillRect(0, 0, W, H);
  ctx.lineJoin = 'round';

  // 各国底图
  for (const c of S.countries.values()) if (c.alive) drawCountry(c);

  // 战争着色（line 中心零点语义）：line>0 = A 推 B（A 蓝辉），line<0 = B 推 A（B 红辉），强度随推进深度
  for (const w of S.wars.values()) {
    let win = null, col = null, pr = 0;
    if (w.line > 0.005) { win = w.a; col = 'rgba(74,111,165,'; pr = w.line; }       // A 推 B → A 蓝
    else if (w.line < -0.005) { win = w.b; col = 'rgba(192,57,43,'; pr = -w.line; } // B 推 A → B 红
    if (!win) continue;
    const c = S.countries.get(win);
    if (!c || !c.alive) continue;
    ctx.fillStyle = col + (0.10 + pr * 0.30).toFixed(3) + ')';
    pathCountry(c, ctx);
    ctx.fill('evenodd');
  }

  // 选中国家被灭 → 回到本国
  if (S.sel && (!S.countries.get(S.sel) || !S.countries.get(S.sel).alive)) { S.sel = S.player; S.uiDirty = true; }

  // 选中高亮
  const sel = S.countries.get(S.sel);
  if (sel && sel.alive) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    pathCountry(sel, ctx);
    ctx.stroke();
  }
  // 玩家金边
  const pc = S.countries.get(S.player);
  if (pc && pc.alive && S.player !== S.sel) {
    ctx.strokeStyle = PLAYER_COLOR;
    ctx.lineWidth = 1.4;
    pathCountry(pc, ctx);
    ctx.stroke();
  }
  // 标签：选中国家 + 玩家
  if (sel && sel.alive) {
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(sel.name, ...proj(sel.centroid[0], sel.centroid[1]));
  }

  if (S.hitDirty) { try { buildHit(); } catch (e) { console.error(e); } }
  if (S.uiDirty) { try { G.renderPanel(); S.uiDirty = false; } catch (e) { console.error('panel:', e); } }
  try { G.renderTopbar(); } catch (e) { console.error('topbar:', e); }
  try { G.renderNews(); } catch (e) { console.error('news:', e); }
  try { G.renderWarBar(); } catch (e) { console.error('warbar:', e); }
};

// ======== 顶部栏 ========
G.renderTopbar = function () {
  $('dateBox').textContent = fmtDate(S.day);
  const sp = [null, $('spd1'), $('spd3'), $('spd8')];
  for (let i = 1; i <= 3; i++) sp[i].classList.toggle('on', S.speedIdx === i);
  $('pauseBtn').textContent = S.paused ? '▶ 继续' : '⏸ 暂停';
  // 警报：玩家被攻击
  const alarm = [...S.wars.values()].some(w => w.b === S.player);
  const ab = $('alarmBtn');
  ab.style.display = alarm ? 'inline-block' : 'none';
  if (alarm) ab.classList.add('blink');
  // 顶部信息
  const c = S.countries.get(S.player);
  const wars = warsOf(S.player).length;
  $('topMsg').textContent = c ? `${c.name}  |  战争 ${wars}/${C.PLAYER_WAR_CAP}  |  工业 ${Math.floor(c.ind)}  |  兵力 ${Math.floor(c.army)}` : '';
  // 预警条（亡国倒计时/威胁提示，由 evalWarn 写入 S.warn）
  const wm = $('warnMsg'); if (!wm) return;
  if (S.warn && S.warn.text) { wm.textContent = S.warn.text; wm.style.display = 'inline-block'; wm.classList.toggle('blink', !!S.warn.critical); }
  else { wm.style.display = 'none'; wm.classList.remove('blink'); }
};

// ======== 新闻滚动 ========
G.renderNews = function () {
  const box = $('newsBox');
  const recent = S.news.slice(-5).reverse();
  box.innerHTML = recent.map(n => `<div class="newsLine${n.major ? ' major' : ''}">${n.text}</div>`).join('');
};

// ======== 玩家战争进度条（中心零点：读 w.line） ========
G.renderWarBar = function () {
  const bar = $('warBar');
  const ws = warsOf(S.player);
  if (!ws.length) { bar.style.display = 'none'; return; }
  bar.style.display = 'block';
  const pname = S.countries.get(S.player).name;
  const rows = ws.map(w => {
    if (w.line === undefined) G.normalizeWar(w);   // 脚本宣战的旧式战争 → 补默认，UI 不出现 NaN
    const myLine = w.a === S.player ? w.line : -w.line;   // >0 我方推进 / <0 敌方推进
    const op = S.countries.get(w.a === S.player ? w.b : w.a);
    const opp = op ? op.name : '?';
    const col = myLine > 0.05 ? '#e8c66a' : (myLine < -0.05 ? '#c0392b' : '#8a93a6');
    const state = myLine > 0.05 ? '推进' : (myLine < -0.05 ? '危急' : '僵持');
    const half = Math.abs(myLine) * 50;                   // 中心零点 → 左右各 50% 半幅
    const fillLeft = myLine >= 0 ? 50 : 50 - half;
    return `<div style="display:flex;justify-content:space-between;font-size:12px;margin-top:6px">
      <span style="color:${col}">${myLine > 0 ? '▲' : (myLine < 0 ? '▼' : '—')} ${pname} vs ${opp}</span>
      <span style="color:${col}">${state} ${Math.round(Math.abs(myLine) * 100)}%</span></div>
      <div class="wbTrack"><div style="position:absolute;left:${fillLeft}%;width:${half}%;height:100%;background:${col};transition:left .15s"></div><div style="position:absolute;left:50%;top:0;bottom:0;width:1px;background:#3a4a6e"></div></div>`;
  }).join('');
  $('wbLabel').textContent = `⚔ 战场（我方 ${pname}）`;
  $('wbNum').innerHTML = rows;
};

// ======== 弹窗（世界冻结：打开时暂停，关闭恢复） ========
// 弹窗优先级：胜利弹窗最高，显示时不被后续事件/征服弹窗顶掉
// 签名 G.modal(title, body, btns, prio, timeout?)：prio 与旧版兼容（main.js 胜利弹窗传 10），
// timeout 可选自动关闭毫秒。打开时若 S.player 存在，记住原 paused 并置 true（世界冻结）。
let modalPrio = 0;
let modalFreeze = false;        // 冻结标记（防嵌套弹窗重复存/恢复）
let modalFreezePaused = false;  // 冻结前 S.paused 原值
G.modal = function (title, body, btns, prio, timeout) {
  const p = prio === undefined ? 0 : prio;
  if ($('overlay').classList.contains('show') && modalPrio > p) return;  // 高优弹窗显示中，低优请求忽略
  modalPrio = p;
  $('modalTitle').textContent = title;
  $('modalBody').textContent = body;
  $('modalBtns').innerHTML = btns.map((b, i) =>
    `<button class="actionBtn" id="mb_${i}" style="flex:0 0 auto">${b.t}</button>`).join('');
  $('overlay').classList.add('show');
  btns.forEach((b, i) => $('mb_' + i).onclick = () => { G.closeModal(); b.f(); });
  // 世界冻结：珍珠港/慕尼黑等事件弹窗期间世界停止推进
  if (!modalFreeze) {
    modalFreeze = true;
    modalFreezePaused = !!S.paused;
    if (S.player) S.paused = true;
  }
  if (timeout > 0) setTimeout(G.closeModal, timeout);
};
G.closeModal = function () {
  $('overlay').classList.remove('show');
  modalPrio = 0;
  if (modalFreeze) {
    modalFreeze = false;
    if (S.player) S.paused = modalFreezePaused;   // 恢复冻结前的暂停状态
  }
};

// ======== 操作指南（新模型文案） ========
G.showHelp = function () {
  G.modal('铁与火 1936 · 操作指南', `【核心玩法】
你领导一个国家，从 1936 年 1 月 1 日启程。
每日产出 IP = 工厂数 × 工业科技；其中 ${Math.round(C.CG_FLOOR * 100)}% 固定用于消费品，
其余由你拉 4 条预算线（恒 = 100%）：🔫 训练新师 / 🏭 建造工厂 / 🔬 科研投入 / 📦 军需储备。

【怎么赢】
每个大国都有历史目标（侧栏 🎯 目标一栏）：
征服全部目标国家 → 弹胜利！小国为沙盒模式，自由改写历史。

【战争：战线分兵与姿态】
· 点地图上的邻国 → 宣战 → 侧栏「战线管理」逐条指挥
· 每条战线是中心零点条：右 = 你推进，左 = 你失守（百分比显示）
· 分兵：＋/− 调整该线投入师数；总投入不能超过可用师（驻军锁死不可前线）
· 姿态四选一：攻（推得快但烧补给耗兵力）/ 待（平稳）/ 守（地形加成）/ 退（保兵让地）
· 战力 = 投入师 × 武器科技 × 后勤科技 × 战备 × 补给/装备系数 × 姿态，多线会被分摊
· 🤝 有限和平：按战线位置赔款，双方休战 ${C.LIM_TRUCE_DAYS} 天
· 🏳 撤退止损：设撤退姿态并停战保兵（优于死磕到底）
· 全面吞并：把战线推满 100% 且对方体量不超你 2 倍 → 整国并入
· 吞并后休战 ${C.TRUCE_DAYS} 天；白和 ${C.WHITE_TRUCE} 天；无接触 ${C.NO_CONTACT_DAYS} 天/双方残/超 ${C.FORCE_PEACE_DAYS} 天自动停战

【生产】
· 造师 ${C.DIV_COST} IP/师；造厂边际成本递增；扩军上限 = min(人口×动员, 工业×${C.EQ_LIMIT})
· 新师编成先进训练队列（和平 ${C.DIV_TRAIN_DAYS} 天 / 战时 ${C.DIV_TRAIN_DAYS * C.TRAIN_WAR_MULT} 天成军）——连续战争动员新兵质量差，训练更久
· 军需储备(resv) → 补给(上限工业×${C.SUPPLY_LIMIT}) + 装备(上限工业×${C.EQ_LIMIT})，打仗烧这两样，见底战力塌缩
· 科研：武器提升战力、工业提升产出、后勤降低补给耗
· 吞并他国 → 产能 40% 起步，其余 12 个月缓缓回升

【操作】
· 空格 = 暂停，+ / - = 调速，Esc = 关弹窗
· 本国被灭 → 自动换国续玩；每半年自动存档`, [{ t: '▶ 重新看新手引导', f: () => G.startTutorial(true) }, { t: '明白了', f: () => {} }]);
};

// ======== 玩家被灭 → 换国 ========
G.showSwitch = function () {
  const cands = [];
  for (const c of S.countries.values()) if (c.alive) cands.push(c);
  const list = cands.filter(c => c.neigh.includes(S.player) || c.ind > 15)
    .sort((a, b) => b.ind - a.ind).slice(0, 12);
  const btns = list.map(c => ({ t: `${flagOf(c.key)} ${c.name}`, f: () => G.switchTo(c.key) }));
  btns.push({ t: '🏳 返回开始页', f: () => location.reload() });
  // 亡国原因（由 diagnoseDeath 写入 S.deathInfo）
  const base = '你的国家已被征服。\n\n选择接下来扮演的国家，继续这个战火中的世界：';
  const body = S.deathInfo ? `${S.deathInfo.aggressorName} 在 ${fmtDateFull(S.deathInfo.day)} 征服了你。\n\n${S.deathInfo.reason}\n\n${base}` : base;
  G.modal('换国续玩', body, btns);
};

G.switchTo = function (key) {
  S.deathInfo = null; S.warn = { text: '', critical: false }; S.powerHist = [];   // 换国清空亡国/预警/战力史
  const old = S.countries.get(S.player);
  if (old) old.isPlayer = false;
  const c = S.countries.get(key);
  if (!c) return;
  c.isPlayer = true;
  S.player = key;
  S.playerDead = false;
  S.over = false;   // 复位亡国弹窗标记（否则换国后第二次亡国弹窗被吞）
  S.sel = key;
  S.pBonus = C.PLAYER_BONUS[S.diff - 1];
  news(`你现在领导 ${c.name}。`, true);
  S.uiDirty = true;
  G.closeModal();
};

// ======== 侧栏面板 ========
G.renderPanel = function () {
  const c = S.countries.get(S.sel);
  const p = $('panel');
  if (!c) { p.innerHTML = ''; return; }
  const isP = c.isPlayer;
  const r = (k, v) => `<div class="pStat"><span class="k">${k}</span><span class="v">${v}</span></div>`;
  const wars = warsOf(c.key);

  let h = `<div class="panelTitle">${flagOf(c.key)} ${c.name} <span style="font-size:11px;color:#7a8396">${c.leader}</span></div>`;
  h += r('政体', `${ideoName(c.ideo)}${c.rivals && c.rivals.length ? ' · 宿敌:' + c.rivals.map(x => (S.countries.get(x) ? S.countries.get(x).name : NAME_OF[x] || x)).slice(0, 2).join('、') : ''}`);
  h += r('工业', Math.floor(c.ind) + ' 厂');
  h += r('兵力', Math.floor(c.army) + ' 师');
  h += r('人口', fmtPop(c.pop) + ' · 扩军上限 ' + Math.floor(Math.min(c.pop * C.MAN_LIMIT, c.ind * C.EQ_LIMIT)) + ' 师');
  const wtech = c.tw >= C.RESEARCH.w.max ? '满' : (c.tw ? 'W' + c.tw : '无');
  const itech = c.ti >= C.RESEARCH.i.max ? '满' : (c.ti ? 'I' + c.ti : '无');
  const ltech = c.tl >= C.RESEARCH.l.max ? '满' : (c.tl ? 'L' + c.tl : '无');
  h += r('科技', `武器 ${wtech} · 工业 ${itech} · 后勤 ${ltech}`);
  // 战况行：战争中 / 休战至某日（含剩余天数）/ 和平。休战含全局（吞并后）+ per-pair（有限和平/白和）
  const wCnt = wars.length;
  const trAll = Math.max(c.truceUntil || 0, ...Object.values(c.truce || {}));
  const tr = trAll > S.day ? trAll - S.day : 0;
  h += r('战况', wCnt ? '⚔ 战争中 ' + wCnt + ' 场' : (tr ? `🕊 休战至 ${fmtDate(trAll)}（还有 ${tr} 天）` : '🕊 和平'));

  if (isP) {
    // 难度披露（P0-3：普通/困难无隐藏加成，简单 +45% 明确展示）
    const diffTxt = S.diff === 1 ? '简单 · 指挥辅助 +45%' : (S.diff === 3 ? '困难 · AI 侵略性/产能更高' : '普通 · 指挥辅助 无');
    h += `<div style="font-size:12px;color:#9aa3b5;margin-bottom:4px">🎚 难度：${diffTxt}</div>`;
    // 目标模式进度（含「已被他国吞并」标注）
    const g = GOALS[c.key];
    if (g) {
      const done = g.targets.filter(t => (c.conquered || []).includes(t)).length;
      h += `<div class="pSec" id="goalSec">🎯 目标：${g.title}（${done}/${g.targets.length}）</div>`;
      for (const t of g.targets) {
        const owned = (c.conquered || []).includes(t);
        const tk = S.countries.get(t);
        const tName = NAME_OF[t] || (tk && tk.name) || t;
        let row;
        if (owned) row = `<span style="color:#8fca6a">✓ ${tName}</span>`;
        else if (tk && tk.alive) row = `<span style="color:#7a8396">· ${tName}</span>`;
        else {
          const conq = conquerorOf(t);
          row = conq ? `<span style="color:#c0392b">✝ 已被 ${conq.name} 吞并</span>` : `<span style="color:#7a8396">✝ 已灭亡</span>`;
        }
        h += `<div style="font-size:12px;margin-left:6px">${row}</div>`;
      }
    } else {
      h += `<div class="pSec" id="goalSec">🎯 沙盒模式：无固定目标，改写历史随你心</div>`;
    }

    // ---- 生产管理：4 线预算（硬和 = 1）+ CG 地板 + 军需储备详情 ----
    h += prodSection(c);

    // ---- 战线管理（取代旧战争指挥按钮） ----
    h += `<div class="pSec" id="frontSec">⚔ 战线管理（${wars.length}）</div>`;
    if (!wars.length) h += `<div style="font-size:12px;color:#7a8396">没有交战中的战线。宣战邻国或等待战火。</div>`;
    else for (const w of wars) h += frontBlock(c, w);

    // ---- 宣战（本国才显示） ----
    const caps = warsOf(c.key).length >= C.PLAYER_WAR_CAP;
    h += `<div class="pSec" id="declareSec">⚔ 宣战目标（邻国/宿敌）</div>`;
    if (caps) { h += `<div style="font-size:12px;color:#e8805a">战争已达上限 ${C.PLAYER_WAR_CAP} 场，需先议和。</div>`; }
    else {
      const targets = c.neigh.map(k => S.countries.get(k)).filter(t => t && t.alive && t.key !== c.key);
      if (!targets.length) h += `<div style="font-size:12px;color:#7a8396">没有可宣战的目标。</div>`;
      for (const t of targets) h += declareBtn(t);
    }
  } else {
    // 看别国：军情分析 + 战争列表 + 宣战
    h += `<div class="btnRow"><button class="actionBtn" onclick="S.sel=S.player;S.uiDirty=true">🏠 返回本国</button></div>`;
    const P = S.countries.get(S.player);
    if (P) {
      h += `<div class="pSec">📡 军情分析（${P.name} 视角）</div>`;
      const eP = G.powerOf(P), eC = G.powerOf(c);
      const ratio = eC > 0 ? eP / eC : 9;
      const o = oddsOf(ratio);
      h += r('我方战力', Math.floor(eP));
      h += r('对方战力', Math.floor(eC));
      h += `<div class="pStat"><span class="k">战力比</span><span class="v" style="color:${o.col}">${o.t} ×${ratio.toFixed(2)}</span></div>`;
    }
    h += declareBtn(c);
    if (wars.length) h += simpleWarList(c);
  }
  p.innerHTML = h;
};

// 生产管理区（玩家）：4 滑条 + CG 地板 + 军需储备存量 + 科研
function prodSection(c) {
  const plan = S.playerPlan;
  const ip = c.ind * C.TECH_I[c.ti];
  const base = ip * (1 - C.CG_FLOOR);
  let h = `<div class="pSec">◈ 生产分配（每日 ${Math.floor(ip)} IP）</div>`;
  h += `<div style="font-size:11px;color:#8a93a6;margin-bottom:4px">🥫 消费品固定 ${Math.round(C.CG_FLOOR * 100)}% 产出（${Math.floor(ip * C.CG_FLOOR)} IP/日），不可分配</div>`;
  h += `<div style="display:flex;height:5px;border-radius:3px;overflow:hidden;margin-bottom:8px;background:#1c2331"><div style="width:${C.CG_FLOOR * 100}%;background:#5a709e"></div></div>`;
  h += `<div id="planBlock">`;
  h += slider('div', '🔫 训练新师', plan.div);
  h += slider('fact', '🏭 建造工厂', plan.fact);
  h += slider('res', '🔬 科研投入', plan.res);
  h += slider('resv', '📦 军需储备', plan.resv);
  h += `<div id="planSum" style="font-size:12px;color:#9aa3b5;margin-top:4px">📊 造兵 ${Math.round(plan.div * 100)}% · 造厂 ${Math.round(plan.fact * 100)}% · 科研 ${Math.round(plan.res * 100)}% · 军需 ${Math.round(plan.resv * 100)}% = 100%</div>`;
  h += `<div id="resvInfo" style="font-size:11px;color:#9aa3b5;margin-top:2px">${resvInfoHtml(c)}</div>`;
  h += `<div id="trainInfo" style="font-size:11px;color:#9aa3b5;margin-top:2px">${trainInfoHtml(c)}</div>`;
  h += `</div>`;
  h += researchHtml(c, base, plan.res);
  return h;
}

// 军需储备明细：补给 + 装备（上限 = 工业 × 常量）
function resvInfoHtml(c) {
  return `⚙ 装备 ${c.equip.toFixed(1)}/${(c.ind * C.EQ_LIMIT).toFixed(0)} · 🍞 补给 ${c.supply.toFixed(1)}/${(c.ind * C.SUPPLY_LIMIT).toFixed(0)}`;
}

// 训练队列状态：训练中师数 + 每日成型速率 + 成型天数（战时连续动员新兵质量差 → 训练更久）
function trainInfoHtml(c) {
  const n = c.training || 0;
  if (n <= 0) return `🛠 训练队列空闲（新编成的师需 ${C.DIV_TRAIN_DAYS} 天训练才能上前线）`;
  const atWar = warsOf(c.key).length > 0;
  const tdays = atWar ? C.DIV_TRAIN_DAYS * C.TRAIN_WAR_MULT : C.DIV_TRAIN_DAYS;
  return `🛠 训练中 ${n} 师 · 每日成型 ${(n / tdays).toFixed(2)} 师 · ${atWar ? '战时' : '和平'} ${tdays} 天成军`;
}

// 科研显示：在研项目（类型/等级/进度/每日投入）+ 三线科技等级
function researchHtml(c, base, resFrac) {
  let h = `<div class="pSec">◈ 科研</div>`;
  if (c.research) {
    const R = C.RESEARCH[c.research.type];
    const pct = Math.min(100, c.research.done / c.research.cost * 100);
    const lvlName = ['I', 'II', 'III', 'IV'][c.research.lvl - 1] || c.research.lvl;
    h += `<div id="resLive" style="font-size:12px;color:#e8c66a">🔬 在研：${R.name} ${lvlName} · ${pct.toFixed(0)}% · 每日 ${(base * resFrac).toFixed(1)} IP</div>`;
    h += `<div class="warP" style="height:5px;margin-top:3px"><i style="left:0;width:${pct}%;background:#c9a23e"></i></div>`;
  } else if (c.tw < C.RESEARCH.w.max || c.ti < C.RESEARCH.i.max || c.tl < C.RESEARCH.l.max) {
    h += `<div style="font-size:12px;color:#7a8396">🔬 自动研究：武器→工业→后勤</div>`;
  } else {
    h += `<div style="font-size:12px;color:#7a8396">全部科技已满</div>`;
  }
  const wl = c.tw >= C.RESEARCH.w.max ? '满' : (c.tw ? 'W' + c.tw : '无');
  const il = c.ti >= C.RESEARCH.i.max ? '满' : (c.ti ? 'I' + c.ti : '无');
  const ll = c.tl >= C.RESEARCH.l.max ? '满' : (c.tl ? 'L' + c.tl : '无');
  h += `<div style="font-size:12px;color:#9aa3b5;margin-top:4px">武器 ${wl} · 工业 ${il} · 后勤 ${ll}（后勤降补给耗）</div>`;
  return h;
}

// 玩家单战线管理块：敌方 + 战力 + 中心零点战线条 + 分兵 + 姿态 + 议和/撤退
function frontBlock(P, w) {
  if (w.line === undefined) G.normalizeWar(w);   // 脚本宣战的旧式战争 → 补默认
  const side = w.a === P.key ? 'a' : 'b';
  const os = side === 'a' ? 'b' : 'a';
  const en = S.countries.get(w[os]);
  const myLine = side === 'a' ? w.line : -w.line;       // >0 我方推进
  const eMe = G.evalFront(P, w, side);
  const eEn = en ? G.evalFront(en, w, os) : 0;
  const cS = side === 'a' ? 'A' : 'B';
  const commit = w['commit' + cS] || 0;
  const posture = w['posture' + cS] || 'hold';
  const avail = G.availableOf(P);
  const pct = Math.round(Math.abs(myLine) * 100);
  const col = myLine > 0.05 ? '#e8c66a' : (myLine < -0.05 ? '#c0392b' : '#8a93a6');
  const state = myLine > 0.05 ? `推进 ${pct}%` : (myLine < -0.05 ? `失守 ${pct}%` : '僵持');
  const half = Math.abs(myLine) * 50;                    // 中心零点：半幅 50%
  const fillLeft = myLine >= 0 ? 50 : 50 - half;
  const postureBtns = POSTURES.map(p => {
    const on = posture === p.k;
    return `<button onclick="G.setFront(${w.id},'${side}',{posture:'${p.k}'});S.uiDirty=true" title="${p.tip}" style="flex:1;font-size:12px;padding:4px 0;border-radius:4px;border:1px solid ${on ? '#5a709e' : '#2f3850'};background:${on ? '#3a4a6e' : '#1c2331'};color:${on ? '#fff' : '#9aa3b5'};font-weight:${on ? 'bold' : 'normal'}">${p.label}</button>`;
  }).join('');
  return `<div class="warLine" style="margin-top:8px">
    <div class="warHead">
      <span class="att">${flagOf(w[os])} ${en ? en.name : '?'}</span>
      <span style="color:${col};font-weight:bold">${state}</span>
    </div>
    <div class="warP" style="height:8px">
      <i style="left:${fillLeft}%;width:${half}%;background:${col}"></i>
      <i style="left:50%;width:1px;background:#3a4a6e"></i>
    </div>
    <div style="display:flex;justify-content:space-between;font-size:11px;color:#7a8396;margin-top:2px">
      <span>我方战力 ${Math.floor(eMe)} vs 敌方 ${Math.floor(eEn)}</span><span>已战 ${w.days} 天</span>
    </div>
    <div style="display:flex;align-items:center;justify-content:space-between;margin-top:6px">
      <button style="padding:3px 8px;border-radius:4px;border:1px solid #2f3850;background:#1c2331;color:#d7dbe2;font-size:12px" onclick="G.fixCommit(${w.id},'${side}',-1)">− 分兵</button>
      <span style="font-size:12px;color:#9aa3b5">投入 <b>${Math.round(commit)}</b> 师 / 可用 ${Math.floor(avail)}</span>
      <button style="padding:3px 8px;border-radius:4px;border:1px solid #2f3850;background:#1c2331;color:#d7dbe2;font-size:12px" onclick="G.fixCommit(${w.id},'${side}',1)">＋ 增兵</button>
    </div>
    <div style="display:flex;gap:4px;margin-top:6px">${postureBtns}</div>
    <div style="font-size:11px;color:#7a8396;margin-top:3px">${POSTURE_TIP[posture]}</div>
    <div class="btnRow">
      <button class="actionBtn" title="有限和平：按战线位置赔款，双方休战 ${C.LIM_TRUCE_DAYS} 天。开战满 ${C.MIN_PEACE_DAYS} 天、且我方不处明显劣势才被对方接受" onclick="G.frontPeace(${w.id})">🤝 有限和平</button>
      <button class="actionBtn warn" title="撤退：设撤退姿态，战线持续回撤、战备恢复、损耗保全。战争不会立即结束——靠议和/失去接触/战线到底结算" onclick="G.doRetreat(${w.id})">🏳 撤退</button>
    </div>
  </div>`;
}

// 非玩家国家的简要战争列表
function simpleWarList(c) {
  const wars = warsOf(c.key);
  let h = `<div class="pSec">⚔ 战争（${wars.length}）</div>`;
  for (const w of wars) {
    if (w.line === undefined) G.normalizeWar(w);   // 旧式战争补默认
    const side = w.a === c.key ? 'a' : 'b';
    const os = side === 'a' ? 'b' : 'a';
    const op = S.countries.get(w[os]);
    const myLine = side === 'a' ? w.line : -w.line;
    const col = myLine > 0.05 ? '#e8c66a' : (myLine < -0.05 ? '#c0392b' : '#8a93a6');
    const state = myLine > 0.05 ? `推进 ${Math.round(myLine * 100)}%` : (myLine < -0.05 ? `失守 ${Math.round(-myLine * 100)}%` : '僵持');
    const half = Math.abs(myLine) * 50;
    const fillLeft = myLine >= 0 ? 50 : 50 - half;
    h += `<div class="warLine"><div class="warHead">
      <span class="att">${w.a === c.key ? '攻' : '守'} ${op ? op.name : '?'}</span>
      <span style="color:${col}">${state} · ${w.days}天</span></div>
      <div class="warP"><i style="left:${fillLeft}%;width:${half}%;background:${col}"></i><i style="left:50%;width:1px;background:#3a4a6e"></i></div></div>`;
  }
  return h;
}

function slider(type, label, val) {
  return `<div class="sliderRow"><div class="lbl"><span>${label}</span><span id="pct_${type}">${Math.round(val * 100)}%</span></div>
    <input id="sl_${type}" type="range" min="0" max="100" value="${Math.round(val * 100)}" oninput="G.setPlan('${type}', this.value)"></div>`;
}

// ======== 玩家操作 ========
// 4 线硬和 = 1：拖某条时，超出部分按固定优先级（res→resv→fact→div）从其他线扣减；
// 拖低时释放的额度反向回流到最保底的线。任何时刻四线相加精确 = 1。
G.setPlan = function (type, val) {
  const plan = S.playerPlan;
  let v = Math.max(0, Math.min(1, (+val) / 100));
  plan[type] = v;
  let tot = plan.div + plan.fact + plan.res + plan.resv;
  const deficit = 1 - tot;
  const order = PLAN_ORDER.filter(k => k !== type);   // 被动让位时跳过正在拖的线
  if (deficit < -1e-9) {
    // 超 1：按优先级扣减
    let excess = -deficit;
    for (const k of order) {
      if (excess < 1e-9) break;
      const cut = Math.min(plan[k], excess);
      plan[k] -= cut; excess -= cut;
    }
  } else if (deficit > 1e-9) {
    // 不足 1：额度反向回流到最保底的非拖动线
    let need = deficit;
    for (const k of [...order].reverse()) {
      if (need < 1e-9) break;
      const give = Math.min(1 - plan[k], need);
      plan[k] += give; need -= give;
    }
  }
  tot = plan.div + plan.fact + plan.res + plan.resv;
  if (tot > 1 + 1e-9) plan[type] = Math.max(0, plan[type] - (tot - 1));   // 兜底 clamp
  syncPlanUI();
};

// 拖滑条后就地同步 DOM（面板不整体重绘，保证响应快）
function syncPlanUI() {
  const plan = S.playerPlan;
  for (const k of ['div', 'fact', 'res', 'resv']) {
    const el = $('sl_' + k); if (el) el.value = Math.round(plan[k] * 100);
    const pt = $('pct_' + k); if (pt) pt.textContent = Math.round(plan[k] * 100) + '%';
  }
  const sum = $('planSum');
  if (sum) sum.textContent = `📊 造兵 ${Math.round(plan.div * 100)}% · 造厂 ${Math.round(plan.fact * 100)}% · 科研 ${Math.round(plan.res * 100)}% · 军需 ${Math.round(plan.resv * 100)}% = 100%`;
  const rv = $('resvInfo');
  if (rv) { const c = S.countries.get(S.player); if (c) rv.textContent = resvInfoHtml(c); }
  // 科研在研行：拖 res 滑条后即时同步「每日 X IP」（整面板重绘前不滞后）
  const rl = $('resLive');
  if (rl) {
    const c = S.countries.get(S.player);
    if (c && c.research) {
      const R = C.RESEARCH[c.research.type];
      const pct = Math.min(100, c.research.done / c.research.cost * 100);
      const lvlName = ['I', 'II', 'III', 'IV'][c.research.lvl - 1] || c.research.lvl;
      const base = c.ind * C.TECH_I[c.ti] * (1 - C.CG_FLOOR);
      rl.textContent = `🔬 在研：${R.name} ${lvlName} · ${pct.toFixed(0)}% · 每日 ${(base * plan.res).toFixed(1)} IP`;
    }
  }
}
G.doDeclare = function (tk) {
  const ok = G.declareWar(S.player, tk);
  if (!ok) news('无法宣战：可能处于休战或战争数已满。', false);
  S.uiDirty = true;
};
// 战线分兵：步进 = max(1, 当前投入×20%)，最终 clamp 交给 G.setFront（可用师上限）
G.fixCommit = function (wid, side, dir) {
  const w = S.wars.get(wid);
  if (!w) return;
  const s = side === 'a' ? 'A' : 'B';
  const cur = w['commit' + s] || 0;
  const step = Math.max(1, Math.round(cur * 0.2));
  G.setFront(wid, side, { commit: Math.max(0.1, cur + dir * step) });
  S.uiDirty = true;
};
// 主动有限和平（stage1.6：统一走 playerPeace——未满 MIN_PEACE_DAYS / 敌方占优会被拒绝）
G.frontPeace = function (wid) {
  G.playerPeace(wid);
  S.uiDirty = true;
};
G.doPeace = function (wid) {
  G.playerPeace(wid);
  S.uiDirty = true;
};
G.doSurrender = function (wid) {
  G.playerPeace(wid);
  S.uiDirty = true;
};

// ======== 地图点击 ========
map.addEventListener('click', e => {
  const rect = map.getBoundingClientRect();
  const k = countryAtPx(e.clientX - rect.left, e.clientY - rect.top);
  if (k) { S.sel = k; S.uiDirty = true; }
});

// ======== 顶部栏按钮 ========
$('pauseBtn').onclick = () => { S.paused = !S.paused; S.uiDirty = true; };
[1, 3, 8].forEach((n, i) => $('spd' + n).onclick = () => { S.speedIdx = i + 1; S.uiDirty = true; });
$('alarmBtn').onclick = () => { S.sel = S.player; S.uiDirty = true; };
$('helpBtn').onclick = () => G.showHelp();
$('spHelp').onclick = () => G.showHelp();
$('overlay').onclick = e => { if (e.target === $('overlay')) G.closeModal(); };

// 键盘：空格暂停 / +/- 调速 / ESC 关弹窗
document.addEventListener('keydown', e => {
  if (e.code === 'Space') { e.preventDefault(); S.paused = !S.paused; S.uiDirty = true; }
  else if (e.key === '+' || e.key === '=') { S.speedIdx = Math.min(3, S.speedIdx + 1); S.uiDirty = true; }
  else if (e.key === '-') { S.speedIdx = Math.max(0, S.speedIdx - 1); S.uiDirty = true; }
  else if (e.code === 'Escape') G.closeModal();
});

// ======== 开始页 ========
G.uiNewGame = function () {
  $('startPage').classList.add('hide');
  $('spStart').disabled = true;
  setTimeout(() => $('startPage').style.display = 'none', 500);
  setTimeout(() => G.startTutorial(), 650);   // 首次进入自动开新手引导（有存档标记则跳过）
};

function buildStartList() {
  const list = $('spList');
  const q = $('spSearch').value.trim().toLowerCase();
  const arr = [...S.countries.values()].sort((a, b) => b.ind - a.ind || b.army - a.army);
  const filtered = q ? arr.filter(c => c.name.toLowerCase().includes(q)) : arr;
  list.innerHTML = filtered.map(c =>
    `<div class="spItem${c.key === S.sel ? ' sel' : ''}" onclick="S.sel='${c.key}';buildStartList();$('spStart').disabled=false">
      <span><span class="flag">${flagOf(c.key)}</span> ${c.name}<span class="en">${c.key}</span></span>
      <span class="num">🏭${Math.floor(c.ind)} · 💂${Math.floor(c.army)}</span>
    </div>`).join('') || '<div class="spItem">未找到</div>';
}
$('spSearch').addEventListener('input', buildStartList);
$('spStart').onclick = () => { if (S.sel) G.newGame(S.sel, S.diff); };
document.querySelectorAll('.diffBtn').forEach(b => b.onclick = () => {
  document.querySelectorAll('.diffBtn').forEach(x => x.classList.remove('on'));
  b.classList.add('on'); S.diff = +b.dataset.d;
});

// ======== 装配 ========
G.boot = function () {
  G.started = true;
  G.seedWorld();   // 先铺好世界，开始页列表才有的选
  // 有存档 → 显示"继续"按钮
  let hasSave = false;
  try { hasSave = !!localStorage.getItem(SAVE_KEY); } catch (e) {}
  if (hasSave) {
    const cont = document.createElement('button');
    cont.className = 'actionBtn'; cont.id = 'spContinue';
    cont.textContent = '💾 继续上次存档';
    cont.style.cssText = 'margin-bottom:10px;padding:8px 30px;border-radius:20px';
    cont.onclick = () => { if (G.load()) { G.uiNewGame(); } else alert('存档已失效，请重新开始。'); };
    $('spDiff').after(cont);
  }
  buildStartList();
  requestAnimationFrame(frame);
};

G.boot();

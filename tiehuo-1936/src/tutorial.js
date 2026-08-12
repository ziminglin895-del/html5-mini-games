// =====================================================================
// src/tutorial.js — 新手引导层：五步走 + 锚点高亮 + 弹窗兼容
// 挂到 G：startTutorial(force) / tutNext() / tutSkip() / endTutorial()
// 首次进入游戏自动启动；完成后写 localStorage 标记，help 里可强制重看
// Stage 3 更新：覆盖 4 线预算、战线分兵、姿态选择、议和时机
// =====================================================================

const TUT_KEY = 'tyh1936_tut_v1';
let tutState = { active: false, idx: 0, prevSpeed: 2, modalPaused: false };
let tutLoopOn = false;   // rAF 定位循环只启动一次

// ======== 步骤定义（title/text 用函数：④ 按所选国家动态生成） ========
const TUT_STEPS = [
  {
    title: () => '生产分配',
    text: () => '① 生产分配：每日产出 IP = 工厂数 × 工业科技。\n12% 固定用于消费品，其余 88% 由 4 条预算线分配：\n🔫 训练新师 · 🏭 建造工厂 · 🔬 科研投入 · 📦 军需储备。\n四条恒为 100%——拉高一条，其余按优先级自动让位（先让科研，最后让造师）。\n军需储备会拆成补给 + 装备两个存量，打仗全靠它们。',
    anchor: () => $('planBlock'),
    scroll: true,
  },
  {
    title: () => '宣战邻国',
    text: () => '② 宣战邻国：点地图上的邻国，面板出现「⚔ 打 XX」按钮。\n按钮标注大优/占优/五五开/劣势/大劣——兵力远逊对方就别硬碰。\n休战/战争数满/不邻接时按钮会禁用并说明原因。',
    anchor: () => ($('declareSec') ? document.querySelector('#declareSec .btnRow button:not(:disabled)') : null),
    scroll: true,
  },
  {
    title: () => '速度控制',
    text: () => '③ 速度控制：点 3× 或 8× 让时间流动，空等最无聊。\n空格随时暂停，+ / − 微调速。',
    anchor: () => $('spd3'),
    scroll: false,
  },
  {
    title: () => (GOALS[S.player] ? '历史目标' : '沙盒模式'),
    text: () => (GOALS[S.player] ? '④ 历史目标：这是你的历史目标——把 🎯 名单里的国家全部征服即可胜利。\n被别国抢先吞掉的目标会标注「已被 X 吞并」——吞掉吞并者也能继承目标。' : '④ 沙盒模式：小国没有固定目标，改写历史随你心。'),
    anchor: () => $('goalSec'),
    scroll: true,
  },
  {
    title: () => '战线管理',
    text: () => '⑤ 战线管理：宣战后就靠它打赢战争。\n· 中心零点条 = 战线位置：右 = 你推进，左 = 你失守（百分比显示）\n· ＋/− 分兵：把兵力压到最该打的方向\n· 攻/待/守/退 四姿态：攻全力推进但烧补给，待缓慢推进，守几乎不推，退强制回撤保兵\n· 打不动就 🤝 有限和平（赔款休战 90 天）或 🏳 撤退止损\n· 把战线推满 100% 且体量够大 → 吞并整国！',
    anchor: () => (warsOf(S.player).length ? $('frontSec') : null),
    scroll: false,
  },
];

// ======== 显示当前步骤 ========
function tutShow(i) {
  const st = TUT_STEPS[i];
  $('tutStep').textContent = (i + 1) + ' / ' + TUT_STEPS.length;
  $('tutTitle').textContent = st.title();
  $('tutText').textContent = st.text();
  $('tutNext').textContent = i === TUT_STEPS.length - 1 ? '开 始 🎮' : '下一步 →';
  if (st.scroll) {
    const el = st.anchor();
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }
  tutReposition();
}

// 锚点存在 → 高亮该元素、卡片在底部；锚点缺失 → 隐藏高亮、卡片居中
function tutReposition() {
  if (!tutState.active) return;
  const st = TUT_STEPS[tutState.idx];
  const el = st ? st.anchor() : null;
  const spot = $('tutSpot'), card = $('tutCard');
  if (!spot || !card) return;
  if (!el) {
    spot.style.display = 'none';
    card.classList.add('centered');
  } else {
    spot.style.display = 'block';
    const r = el.getBoundingClientRect();
    spot.style.left = r.left + 'px';
    spot.style.top = r.top + 'px';
    spot.style.width = r.width + 'px';
    spot.style.height = r.height + 'px';
    card.classList.remove('centered');
  }
}

// 每帧跟随元素位置（面板重绘/滚动后仍对齐）
function tutTick() {
  if (!tutState.active) { tutLoopOn = false; return; }
  tutReposition();
  requestAnimationFrame(tutTick);
}

// ======== 弹窗兼容：模态弹出时隐藏引导，关闭后恢复 ========
// （ui.js 的 modal 已做世界冻结；这里只管引导层的显隐）
const _modal = G.modal;
G.modal = function (title, body, btns, prio) {
  _modal.call(G, title, body, btns, prio);
  if (tutState.active && $('overlay').classList.contains('show')) {
    $('tutLayer').classList.add('hide');
    tutState.modalPaused = true;
  }
};
const _closeModal = G.closeModal;
G.closeModal = function () {
  _closeModal.call(G);
  if (tutState.active && tutState.modalPaused) {
    $('tutLayer').classList.remove('hide');
    tutState.modalPaused = false;
    tutReposition();
  }
};

// ======== 引导控制 ========
G.startTutorial = function (force) {
  if (!force) { try { if (localStorage.getItem(TUT_KEY)) return; } catch (e) { return; } }
  if (!S.player) return;   // 还没开始游戏不启动
  const wasActive = tutState.active;
  tutState = { active: true, idx: 0, prevSpeed: wasActive ? tutState.prevSpeed : S.speedIdx, modalPaused: false };
  if ($('overlay').classList.contains('show')) G.closeModal();   // 收起任何打开的弹窗
  S.speedIdx = 0; S.paused = false;   // 冻结时间（用 speedIdx，调速按钮只改它）
  $('tutLayer').classList.remove('hide');
  tutShow(0);
  if (!tutLoopOn) { tutLoopOn = true; requestAnimationFrame(tutTick); }
};
G.tutNext = function () {
  if (!tutState.active) return;
  if (tutState.idx >= TUT_STEPS.length - 1) { G.endTutorial(); return; }
  tutState.idx++;
  tutShow(tutState.idx);
};
G.tutSkip = function () { G.endTutorial(); };
G.endTutorial = function () {
  if (S.speedIdx === 0) S.speedIdx = tutState.prevSpeed;   // 玩家若已手动调速则保留其选择
  tutState.active = false;
  $('tutLayer').classList.add('hide');
  try { localStorage.setItem(TUT_KEY, '1'); } catch (e) {}
};

// ======== 按钮绑定 ========
$('tutNext').onclick = () => G.tutNext();
$('tutSkip').onclick = () => G.tutSkip();

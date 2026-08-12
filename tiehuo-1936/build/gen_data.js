// =====================================================================
// build/gen_data.js — 数据管线
// 读取 world-atlas countries-110m (TopoJSON) → 1936 国家几何/邻接/元数据 → src/data.js
// 运行: node build/gen_data.js
// =====================================================================
const fs = require('fs');
const path = require('path');
const topo = require('world-atlas/countries-110m.json');
const { feature } = require('topojson-client');

// =====================================================================
// 1. 1936 合并映射（归属映射，非几何 union）
//    现代边界 → 1936 国家。key 为最终国家键，值 = 并入的源 ISO id 列表
// =====================================================================
const MERGE = {
  'sov': [643, 804, 112, 233, 428, 440, 268, 51, 31, 398, 860, 795, 417, 762, 498], // 苏联(俄+乌+白+波罗的海+外高加索+中亚)
  'yug': [688, 191, 705, 70, 807, 499],                                             // 南斯拉夫(塞尔维亚+克罗地亚+斯洛文尼亚+波黑+马其顿+黑山)
  'cze': [203, 703],                                                                // 捷克斯洛伐克(捷克+斯洛伐克)
  'bri': [356, 586, 50, 104, 144],                                                  // 英属印度(印度+巴基斯坦+孟加拉+缅甸+斯里兰卡)
  'fii': [704, 116, 418],                                                           // 法属印度支那(越南+柬埔寨+老挝)
  'fra': [250, 12, 788, 504],                                                       // 法国+北非殖民地(阿尔及利亚+突尼斯+摩洛哥)
  'ita': [380, 434, 232, 706],                                                      // 意大利+意属利比亚+厄立特里亚+意属索马里
  'spa': [724, 732],                                                                // 西班牙+西属撒哈拉
  'jap': [392, 408, 410, 158],                                                      // 日本+朝鲜+台湾
  'pal': [275, 376, 400],                                                           // 巴勒斯坦托管地(以色列+巴勒斯坦+约旦)
  'syr': [760, 422],                                                                // 法属叙利亚+黎巴嫩
  'sud': [729, 728],                                                                // 英埃苏丹(苏丹+南苏丹)
  '208': [304],                                                                     // 丹麦+格陵兰
  '826': [44],                                                                      // 英国+巴哈马
};

// 无 id 的特殊 geometry（110m 数据缺 ISO 码）按名称归属
const SPECIAL = { 'N. Cyprus': '196', 'Somaliland': '706', 'Kosovo': 'yug' };

// 完全不参与游戏的区域（南极/无人岛）
const EXCLUDE = new Set([10, 260, 238, 540]);

// =====================================================================
// 2. 海路邻接表（手工，key 层面）—— 跨海战略航线的补接
// 注意：key 必须与 META/合并表完全一致（曾用 gre/chi/cub/usa 幽灵 key 导致意大利-希腊、美-古等邻接失效）
// =====================================================================
const SEA_ADJ = [
  // 欧洲内部海峡/地中海
  ['826', 'fra'], ['826', 'ita'], ['826', '840'], ['826', '124'], ['826', '372'], // 英法/地中海/大西洋/加拿大/爱尔兰
  ['276', '826'],                                                                 // 德国-英国：英吉利/北海，海狮计划，德国目标含英国
  ['826', 'bri'], ['826', '036'], ['826', '554'], ['826', '710'], ['826', '818'], // 英国-印度/澳/新/南非/埃及
  ['826', 'sov'], ['fra', 'ita'], ['fra', '840'], ['fra', 'bri'],                 // 北极航线/地中海/大西洋
  ['ita', '840'], ['ita', '818'], ['ita', 'yug'], ['ita', '300'],                 // 意-美/埃及/南斯拉夫/希腊
  ['840', '276'],                                                                 // 美国-德国：诺曼底西线（USA 目标含德国）
  ['spa', 'fra'],
  // 太平洋/大西洋
  ['jap', '840'], ['jap', '156'], ['jap', '608'], ['jap', 'sov'], ['jap', '036'], // 太平洋
  ['jap', 'bri'], ['jap', 'fii'], ['jap', '360'],                                 // 日本南进：英属印度/法属印度支那/印尼（大东亚目标）
  ['156', '840'], ['156', '608'], ['156', 'bri'],
  ['840', '192'], ['840', 'sov'], ['sov', 'jap'], ['sov', '840'], ['sov', '792'], // 白令/日本海/黑海
  ['bri', 'fii'], ['bri', '360'], ['bri', '036'], ['bri', '818'],                 // 印度洋
  ['036', '360'], ['036', '598'], ['036', '554'], ['360', '608'], ['360', 'fii'],
  ['608', 'fii'], ['300', '792'], ['300', '100'],
];

// 明确禁止邻接的对（110m 数据在细窄走廊上的伪接触，如瓦罕走廊使苏联-英属印度看起来相邻）
const ADJ_BLOCK = [
  ['sov', 'bri'],   // 瓦罕走廊隔开苏联与英属印度，1930s 无直接边界
];

// =====================================================================
// 3. 国家元数据（1936）。key 为国家键，未列出国家用默认值
//    ideo: demo民主/fasc法西斯/comm共产
// =====================================================================
const META = {
  // ==== 二战主角 ====
  '276': { name: '德国', ideo: 'fasc', leader: '希特勒', ind: 80, army: 45, pop: 69, tw: 2, ti: 2, agg: 0.9, rivals: ['fra', '616', 'sov'] },
  'sov': { name: '苏联', ideo: 'comm', leader: '斯大林', ind: 100, army: 40, pop: 168, tw: 2, ti: 2, agg: 0.5, rivals: ['276', 'jap'] },
  '826': { name: '英国', ideo: 'demo', leader: '乔治五世', ind: 90, army: 35, pop: 46, tw: 2, ti: 2, agg: 0.3, rivals: ['276'] },
  'fra': { name: '法国', ideo: 'demo', leader: '勃鲁姆', ind: 70, army: 42, pop: 42, tw: 2, ti: 2, agg: 0.25, rivals: ['276', 'ita'] },
  'ita': { name: '意大利', ideo: 'fasc', leader: '墨索里尼', ind: 40, army: 20, pop: 43, tw: 1, ti: 2, agg: 0.6, rivals: ['231', 'fra', '826'] },
  'jap': { name: '日本', ideo: 'fasc', leader: '裕仁', ind: 50, army: 25, pop: 70, tw: 2, ti: 1, agg: 0.85, rivals: ['156', 'sov', '840'] },
  '840': { name: '美国', ideo: 'demo', leader: '罗斯福', ind: 150, army: 20, pop: 128, tw: 2, ti: 2, agg: 0.4, rivals: ['jap'] },
  '616': { name: '波兰', ideo: 'demo', leader: '毕苏斯基', ind: 30, army: 12, pop: 34, tw: 1, ti: 2, agg: 0.12, rivals: ['276'] },
  '156': { name: '中国', ideo: 'demo', leader: '蒋介石', ind: 40, army: 80, pop: 500, tw: 1, ti: 1, agg: 0.2, rivals: ['jap'] },
  // ==== 欧洲 ====
  'cze': { name: '捷克斯洛伐克', ideo: 'demo', leader: '贝奈斯', ind: 25, army: 15, pop: 15, tw: 1, ti: 2, agg: 0.05, rivals: ['276'] },
  'yug': { name: '南斯拉夫', ideo: 'demo', leader: '保罗亲王', ind: 15, army: 12, pop: 14, tw: 1, ti: 1, agg: 0.05, rivals: ['ita'] },
  '040': { name: '奥地利', ideo: 'fasc', leader: '许士尼格', ind: 8, army: 6, pop: 7, tw: 1, ti: 2, agg: 0.1, rivals: [] },
  '348': { name: '匈牙利', ideo: 'fasc', leader: '霍尔蒂', ind: 12, army: 8, pop: 9, tw: 1, ti: 2, agg: 0.15, rivals: [] },
  '642': { name: '罗马尼亚', ideo: 'fasc', leader: '卡罗尔二世', ind: 15, army: 10, pop: 19, tw: 1, ti: 2, agg: 0.1, rivals: ['sov'] },
  '100': { name: '保加利亚', ideo: 'fasc', leader: '鲍里斯三世', ind: 8, army: 6, pop: 6, tw: 1, ti: 1, agg: 0.1, rivals: [] },
  '300': { name: '希腊', ideo: 'demo', leader: '梅塔克萨斯', ind: 10, army: 7, pop: 7, tw: 1, ti: 1, agg: 0.08, rivals: [] },
  '792': { name: '土耳其', ideo: 'demo', leader: '凯末尔', ind: 12, army: 8, pop: 16, tw: 1, ti: 1, agg: 0.1, rivals: [] },
  '056': { name: '比利时', ideo: 'demo', leader: '利奥波德三世', ind: 15, army: 6, pop: 8, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '528': { name: '荷兰', ideo: 'demo', leader: '威廉明娜', ind: 15, army: 6, pop: 8, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '756': { name: '瑞士', ideo: 'demo', leader: '', ind: 10, army: 4, pop: 4, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '752': { name: '瑞典', ideo: 'demo', leader: '古斯塔夫五世', ind: 15, army: 8, pop: 6, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '578': { name: '挪威', ideo: 'demo', leader: '哈康七世', ind: 10, army: 5, pop: 3, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '208': { name: '丹麦', ideo: 'demo', leader: '克里斯蒂安十世', ind: 8, army: 4, pop: 4, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '246': { name: '芬兰', ideo: 'demo', leader: '卡利奥', ind: 10, army: 6, pop: 4, tw: 1, ti: 1, agg: 0.06, rivals: [] },
  '620': { name: '葡萄牙', ideo: 'demo', leader: '萨拉查', ind: 8, army: 5, pop: 7, tw: 1, ti: 1, agg: 0.05, rivals: [] },
  '372': { name: '爱尔兰', ideo: 'demo', leader: '德瓦莱拉', ind: 4, army: 3, pop: 3, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  'spa': { name: '西班牙', ideo: 'demo', leader: '阿萨尼亚', ind: 20, army: 15, pop: 24, tw: 1, ti: 1, agg: 0.1, rivals: [] },
  '442': { name: '卢森堡', ideo: 'demo', leader: '', ind: 1, army: 1, pop: 0.3, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '352': { name: '冰岛', ideo: 'demo', leader: '', ind: 1, army: 1, pop: 0.1, tw: 1, ti: 1, agg: 0.01, rivals: [] },
  '196': { name: '塞浦路斯', ideo: 'demo', leader: '', ind: 1, army: 1, pop: 0.4, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  // ==== 亚洲 ====
  '004': { name: '阿富汗', ideo: 'demo', leader: '查希尔沙阿', ind: 2, army: 3, pop: 5, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '364': { name: '伊朗', ideo: 'demo', leader: '礼萨汗', ind: 6, army: 5, pop: 14, tw: 1, ti: 1, agg: 0.05, rivals: [] },
  '368': { name: '伊拉克', ideo: 'demo', leader: '加齐一世', ind: 3, army: 3, pop: 4, tw: 1, ti: 1, agg: 0.05, rivals: [] },
  '682': { name: '沙特', ideo: 'demo', leader: '伊本·沙特', ind: 2, army: 2, pop: 2, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '818': { name: '埃及', ideo: 'demo', leader: '法鲁克一世', ind: 4, army: 4, pop: 15, tw: 1, ti: 1, agg: 0.05, rivals: [] },
  '231': { name: '埃塞俄比亚', ideo: 'demo', leader: '海尔·塞拉西', ind: 1, army: 5, pop: 9, tw: 1, ti: 1, agg: 0.05, rivals: ['ita'] },
  '496': { name: '蒙古', ideo: 'comm', leader: '乔巴山', ind: 1, army: 3, pop: 1, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '764': { name: '泰国', ideo: 'demo', leader: '銮披汶', ind: 5, army: 5, pop: 8, tw: 1, ti: 1, agg: 0.08, rivals: [] },
  '608': { name: '菲律宾', ideo: 'demo', leader: '奎松', ind: 3, army: 3, pop: 13, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '360': { name: '印度尼西亚', ideo: 'demo', leader: '', ind: 5, army: 5, pop: 60, tw: 1, ti: 1, agg: 0.05, rivals: [] },
  '458': { name: '马来亚', ideo: 'demo', leader: '', ind: 3, army: 2, pop: 4, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '524': { name: '尼泊尔', ideo: 'demo', leader: '', ind: 1, army: 2, pop: 5, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '887': { name: '也门', ideo: 'demo', leader: '', ind: 1, army: 2, pop: 1.5, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '096': { name: '文莱', ideo: 'demo', leader: '', ind: 0, army: 0, pop: 0.1, tw: 1, ti: 1, agg: 0.01, rivals: [] },
  '512': { name: '阿曼', ideo: 'demo', leader: '', ind: 1, army: 1, pop: 0.5, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '634': { name: '卡塔尔', ideo: 'demo', leader: '', ind: 0, army: 0, pop: 0.05, tw: 1, ti: 1, agg: 0.01, rivals: [] },
  '414': { name: '科威特', ideo: 'demo', leader: '', ind: 0, army: 1, pop: 0.1, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '784': { name: '阿联酋', ideo: 'demo', leader: '', ind: 0, army: 0, pop: 0.05, tw: 1, ti: 1, agg: 0.01, rivals: [] },
  // ==== 合并组（殖民地/托管地）====
  'bri': { name: '英属印度', ideo: 'demo', leader: '英王', ind: 20, army: 12, pop: 350, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  'fii': { name: '法属印度支那', ideo: 'demo', leader: '', ind: 4, army: 4, pop: 21, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  'pal': { name: '巴勒斯坦', ideo: 'demo', leader: '', ind: 2, army: 2, pop: 1.5, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  'syr': { name: '叙利亚', ideo: 'demo', leader: '', ind: 2, army: 2, pop: 3, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  'sud': { name: '英埃苏丹', ideo: 'demo', leader: '', ind: 2, army: 2, pop: 6, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  // ==== 亚洲 ====
  '710': { name: '南非', ideo: 'demo', leader: '赫尔佐格', ind: 15, army: 6, pop: 9, tw: 1, ti: 1, agg: 0.05, rivals: [] },
  '566': { name: '尼日利亚', ideo: 'demo', leader: '', ind: 2, army: 2, pop: 18, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '404': { name: '肯尼亚', ideo: 'demo', leader: '', ind: 1, army: 1, pop: 3, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '834': { name: '坦桑尼亚', ideo: 'demo', leader: '', ind: 1, army: 1, pop: 5, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '562': { name: '尼日尔', ideo: 'demo', leader: '', ind: 0, army: 1, pop: 1.5, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '466': { name: '马里', ideo: 'demo', leader: '', ind: 0, army: 1, pop: 3, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '148': { name: '乍得', ideo: 'demo', leader: '', ind: 0, army: 1, pop: 2, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '180': { name: '刚果(金)', ideo: 'demo', leader: '', ind: 2, army: 2, pop: 10, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '024': { name: '安哥拉', ideo: 'demo', leader: '', ind: 2, army: 2, pop: 3, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '508': { name: '莫桑比克', ideo: 'demo', leader: '', ind: 1, army: 1, pop: 5, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '686': { name: '塞内加尔', ideo: 'demo', leader: '', ind: 1, army: 1, pop: 1.8, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '450': { name: '马达加斯加', ideo: 'demo', leader: '', ind: 1, army: 2, pop: 3.5, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '288': { name: '加纳', ideo: 'demo', leader: '', ind: 1, army: 1, pop: 3.5, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '430': { name: '利比里亚', ideo: 'demo', leader: '', ind: 0, army: 1, pop: 1, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  // ==== 美洲 ====
  '124': { name: '加拿大', ideo: 'demo', leader: '麦肯齐·金', ind: 20, army: 5, pop: 11, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '076': { name: '巴西', ideo: 'demo', leader: '瓦加斯', ind: 15, army: 8, pop: 37, tw: 1, ti: 1, agg: 0.05, rivals: [] },
  '032': { name: '阿根廷', ideo: 'demo', leader: '胡斯托', ind: 15, army: 8, pop: 15, tw: 1, ti: 1, agg: 0.05, rivals: [] },
  '484': { name: '墨西哥', ideo: 'demo', leader: '卡德纳斯', ind: 12, army: 6, pop: 19, tw: 1, ti: 1, agg: 0.05, rivals: [] },
  '152': { name: '智利', ideo: 'demo', leader: '', ind: 6, army: 4, pop: 5, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '604': { name: '秘鲁', ideo: 'demo', leader: '', ind: 5, army: 4, pop: 6, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '170': { name: '哥伦比亚', ideo: 'demo', leader: '', ind: 5, army: 4, pop: 8, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '862': { name: '委内瑞拉', ideo: 'demo', leader: '', ind: 4, army: 3, pop: 3, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '192': { name: '古巴', ideo: 'demo', leader: '巴蒂斯塔', ind: 3, army: 3, pop: 4, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '068': { name: '玻利维亚', ideo: 'demo', leader: '', ind: 2, army: 3, pop: 3, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '600': { name: '巴拉圭', ideo: 'demo', leader: '', ind: 2, army: 2, pop: 1, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '858': { name: '乌拉圭', ideo: 'demo', leader: '', ind: 3, army: 2, pop: 2, tw: 1, ti: 1, agg: 0.03, rivals: [] },
  '558': { name: '尼加拉瓜', ideo: 'demo', leader: '', ind: 1, army: 1, pop: 1.3, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '320': { name: '危地马拉', ideo: 'demo', leader: '', ind: 1, army: 2, pop: 2, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '332': { name: '海地', ideo: 'demo', leader: '', ind: 0, army: 1, pop: 3, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '591': { name: '巴拿马', ideo: 'demo', leader: '', ind: 1, army: 1, pop: 0.5, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '218': { name: '厄瓜多尔', ideo: 'demo', leader: '', ind: 2, army: 2, pop: 3, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '214': { name: '多米尼加', ideo: 'demo', leader: '', ind: 1, army: 2, pop: 1.5, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  // ==== 大洋洲 ====
  '036': { name: '澳大利亚', ideo: 'demo', leader: '莱昂斯', ind: 15, army: 5, pop: 7, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '554': { name: '新西兰', ideo: 'demo', leader: '萨维奇', ind: 5, army: 3, pop: 1.5, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '598': { name: '巴布亚新几内亚', ideo: 'demo', leader: '', ind: 1, army: 1, pop: 0.7, tw: 1, ti: 1, agg: 0.02, rivals: [] },
  '242': { name: '斐济', ideo: 'demo', leader: '', ind: 0, army: 1, pop: 0.2, tw: 1, ti: 1, agg: 0.01, rivals: [] },
  '548': { name: '瓦努阿图', ideo: 'demo', leader: '', ind: 0, army: 0, pop: 0.05, tw: 1, ti: 1, agg: 0.01, rivals: [] },
  '090': { name: '所罗门群岛', ideo: 'demo', leader: '', ind: 0, army: 0, pop: 0.1, tw: 1, ti: 1, agg: 0.01, rivals: [] },
  '626': { name: '东帝汶', ideo: 'demo', leader: '', ind: 0, army: 0, pop: 0.4, tw: 1, ti: 1, agg: 0.01, rivals: [] },
};
const DEFAULT_META = { name: '', ideo: 'demo', leader: '', ind: 1, army: 2, pop: 2, tw: 1, ti: 1, agg: 0.03, rivals: [] };

// 未覆盖国家的英文名 → 中文名（最后兜底）
const CN_NAME = {
  'Bahamas': '巴哈马', 'Greenland': '格陵兰', 'Lesotho': '莱索托', 'Costa Rica': '哥斯达黎加',
  'Honduras': '洪都拉斯', 'El Salvador': '萨尔瓦多', 'Belize': '伯利兹', 'Guyana': '圭亚那',
  'Suriname': '苏里南', 'Puerto Rico': '波多黎各', 'Jamaica': '牙买加', 'Zimbabwe': '津巴布韦',
  'Botswana': '博茨瓦纳', 'Namibia': '纳米比亚', 'Mauritania': '毛里塔尼亚', 'Benin': '贝宁',
  'Cameroon': '喀麦隆', 'Togo': '多哥', "Côte d'Ivoire": '科特迪瓦', 'Guinea': '几内亚',
  'Guinea-Bissau': '几内亚比绍', 'Sierra Leone': '塞拉利昂', 'Burkina Faso': '布基纳法索',
  'Central African Rep.': '中非', 'Congo': '刚果(布)', 'Gabon': '加蓬', 'Eq. Guinea': '赤道几内亚',
  'Zambia': '赞比亚', 'Malawi': '马拉维', 'eSwatini': '斯威士兰', 'Burundi': '布隆迪',
  'Gambia': '冈比亚', 'Bhutan': '不丹', 'Albania': '阿尔巴尼亚', 'Djibouti': '吉布提',
  'Somalia': '索马里', 'Uganda': '乌干达', 'Rwanda': '卢旺达', 'Trinidad and Tobago': '特立尼达和多巴哥',
  'S. Sudan': '南苏丹', 'Sudan': '苏丹', 'Bangladesh': '孟加拉', 'Myanmar': '缅甸',
  'Sri Lanka': '斯里兰卡', 'Cambodia': '柬埔寨', 'Laos': '老挝', 'Palestine': '巴勒斯坦',
  'Israel': '以色列', 'Jordan': '约旦', 'Lebanon': '黎巴嫩', 'Syria': '叙利亚',
  'Taiwan': '台湾', 'North Korea': '朝鲜', 'South Korea': '韩国', 'Falkland Is.': '福克兰群岛',
  'New Caledonia': '新喀里多尼亚', 'Antarctica': '南极洲', 'Fr. S. Antarctic Lands': '法属南部领地',
  'W. Sahara': '西撒哈拉', 'Somaliland': '索马里', 'N. Cyprus': '北塞浦路斯', 'Kosovo': '科索沃',
};

// =====================================================================
// 4. 主逻辑
// =====================================================================
const srcToKey = {};
const P3 = n => String(n).padStart(3, '0'); // ISO 数字码统一补成 3 位字符串（'051' 亚美尼亚等）
for (const [key, ids] of Object.entries(MERGE)) ids.forEach(id => { srcToKey[P3(id)] = key; });

// ---- 展开几何 + 归属分组 ----
const fc = feature(topo, topo.objects.countries);
const countries = new Map(); // key -> { key, polys, meta }

function keyOf(geom) {
  if (geom.id !== undefined) return srcToKey[geom.id] || String(geom.id);
  return SPECIAL[geom.properties.name] || String(geom.id);
}

fc.features.forEach((f) => {
  if (f.id !== undefined && EXCLUDE.has(+f.id)) return;
  if (f.id === undefined) {
    if (['Antarctica', 'Fr. S. Antarctic Lands', 'Falkland Is.', 'New Caledonia'].includes(f.properties.name)) return;
  }
  const key = keyOf(f);
  if (key === undefined || key === 'undefined') return;
  if (!countries.has(key)) countries.set(key, { key, polys: [], meta: META[key] || { ...DEFAULT_META, name: CN_NAME[f.properties.name] || f.properties.name } });
  const c = countries.get(key);
  const coords = f.geometry.coordinates;
  const polys = f.geometry.type === 'MultiPolygon' ? coords : [coords];
  polys.forEach(poly => {
    // poly = [outer, hole?...]，坐标 round 3 位
    c.polys.push(poly.map(ring => ring.map(pt => [+pt[0].toFixed(3), +pt[1].toFixed(3)])));
  });
});

// ---- 邻接：三层混合 ----
// ① arcAdj：TopoJSON 弧线共享（真实陆地边界最可靠来源）
// ② distAdj：点距阈值邻接（110m 粗分辨率下被简化"撑开"的真实边界靠它补回，如丹瑞/意瑞）
// ③ SEA_ADJ：手工海路战略航线（跨洋投送，如英美/美苏/日美）
// 最后用 ADJ_BLOCK 剔除细窄走廊伪接触（如瓦罕走廊）。
// 历史教训：纯 arc 邻接在 110m 下会产生跨洲伪邻接（日本-埃塞俄比亚/苏联-巴新/意大利-海地），
//   必须用距离过滤杀干净；纯距离邻接又会漏掉被粗分辨率撑开的小国边界，所以两层并用。
const DIST_ADJ = 0.5;     // 距离邻接阈值（度）：真实边界/窄海峡
const ARC_KEEP = 1.5;     // arc 邻接保留的最大距离（度）：超过即视为跨洲伪邻接

// 点集 + 外包络（用于距离检测）
const cbox = {}, cpts = {};
for (const c of countries.values()) {
  let mLo = 1e9, mLa = 1e9, MHi = -1e9, MHa = -1e9; const arr = [];
  for (const poly of c.polys) for (const ring of poly) for (const [lo, la] of ring) {
    if (lo < mLo) mLo = lo; if (lo > MHi) MHi = lo;
    if (la < mLa) mLa = la; if (la > MHa) MHa = la;
    arr.push(lo, la);
  }
  cbox[c.key] = [mLo, mLa, MHi, MHa];
  cpts[c.key] = Float64Array.from(arr);
}
function boxDist(ka, kb) {
  const A = cbox[ka], B = cbox[kb]; let dLo = Infinity;
  for (const [a0, a1, b0, b1] of [[A[0], A[2], B[0], B[2]], [A[0], A[2], B[0] + 360, B[2] + 360], [A[0] - 360, A[2] - 360, B[0], B[2]]]) {
    const d = a1 < b0 ? b0 - a1 : (b1 < a0 ? a0 - b1 : 0);
    if (d < dLo) dLo = d;
  }
  const dLa = A[1] > B[3] ? A[1] - B[3] : (B[1] > A[3] ? B[1] - A[3] : 0);
  return Math.max(dLo, dLa);
}
// 点对最小距离（≤cap 则返回 true；日期变更线安全）
function nearUnder(ka, kb, cap) {
  if (!cbox[ka] || !cbox[kb]) return false;   // 被排除区域（南极洲等）无点集
  if (boxDist(ka, kb) > cap) return false;
  const PA = cpts[ka], PB = cpts[kb], cap2 = cap * cap;
  for (let i = 0; i < PA.length; i += 2) {
    const x = PA[i], y = PA[i + 1];
    for (let j = 0; j < PB.length; j += 2) {
      let dx = PB[j] - x, dy = PB[j + 1] - y;
      if (dx > 180) dx -= 360; else if (dx < -180) dx += 360;
      if (dx * dx + dy * dy <= cap2) return true;
    }
  }
  return false;
}

// ① arc 共享弧线邻接
const arcGeom = new Map();
function walkArcs(a, cb) {
  if (typeof a === 'number') { cb(a); return; }
  a.forEach(x => walkArcs(x, cb));
}
topo.objects.countries.geometries.forEach((g) => {
  const key = keyOf(g);
  if (key === undefined) return;
  walkArcs(g.arcs, a => {
    const abs = Math.abs(a);
    if (!arcGeom.has(abs)) arcGeom.set(abs, new Set());
    arcGeom.get(abs).add(key);
  });
});
const arcAdj = new Map();
const addPair = (m, a, b) => {
  if (!a || !b || a === b) return;
  if (!m.has(a)) m.set(a, new Set());
  if (!m.has(b)) m.set(b, new Set());
  m.get(a).add(b); m.get(b).add(a);
};
arcGeom.forEach((keys) => {
  const arr = [...keys];
  if (arr.length < 2) return;
  for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) addPair(arcAdj, arr[i], arr[j]);
});

// ② 距离邻接
const distAdj = new Map();
const allKeys = [...countries.keys()];
for (let i = 0; i < allKeys.length; i++) {
  for (let j = i + 1; j < allKeys.length; j++) {
    const a = allKeys[i], b = allKeys[j];
    if (nearUnder(a, b, DIST_ADJ)) addPair(distAdj, a, b);
  }
}

// ③ 合成最终邻接
const adj = new Map();
const putAll = (m) => { for (const [k, s] of m) { if (!adj.has(k)) adj.set(k, new Set()); for (const x of s) adj.get(k).add(x); } };
putAll(distAdj);                                          // 距离邻居全保留
for (const [k, s] of arcAdj) {                            // arc 邻居只留距离够近的（杀跨洲伪邻接）
  for (const x of s) if (adj.get(k)?.has(x) || nearUnder(k, x, ARC_KEEP)) addPair(adj, k, x);
}
SEA_ADJ.forEach(([a, b]) => addPair(adj, a, b));          // 手工战略海路
for (const [a, b] of ADJ_BLOCK) { if (adj.get(a)) adj.get(a).delete(b); if (adj.get(b)) adj.get(b).delete(a); }

// ---- 质心（包围盒中心，用于标签）----
const out = [];
countries.forEach((c) => {
  let minLon = 1e9, maxLon = -1e9, minLat = 1e9, maxLat = -1e9;
  c.polys.forEach(poly => poly[0].forEach(([lon, lat]) => {
    if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
  }));
  out.push({
    key: c.key,
    name: c.meta.name || c.key,
    centroid: [+( (minLon + maxLon) / 2 ).toFixed(2), +((minLat + maxLat) / 2).toFixed(2)],
    polys: c.polys,
    adj: adj.has(c.key) ? [...adj.get(c.key)] : [],
    meta: {
      ideo: c.meta.ideo, leader: c.meta.leader || '', ind: c.meta.ind, army: c.meta.army,
      pop: c.meta.pop, tw: c.meta.tw, ti: c.meta.ti, agg: c.meta.agg, rivals: c.meta.rivals,
    },
  });
});

// ---- 写出 ----
const worldData = {
  version: '1.0.0',
  scenario: '1936',
  countries: out,
};
const js = `// GENERATED by build/gen_data.js — 请勿手改，重跑 node build/gen_data.js 生成
const WORLD_DATA = ${JSON.stringify(worldData)};
const SEA_ADJ = ${JSON.stringify(SEA_ADJ)};
`;
fs.writeFileSync(path.join(__dirname, '..', 'src', 'data.js'), js, 'utf8');

// ---- 统计与邻接核对 ----
console.log(`国家数: ${out.length}`);
console.log(`data.js 体积: ${(js.length / 1024).toFixed(1)} KB`);
const byKey = Object.fromEntries(out.map(c => [c.key, c.name]));
const check = (a, b) => {
  const ca = out.find(c => c.key === a), cb = out.find(c => c.key === b);
  const hit = ca && cb && ca.adj.includes(b);
  console.log(`${hit ? '✓' : '✗'} 邻接 ${byKey[a] || a} — ${byKey[b] || b}`);
};
check('276', '616'); check('276', 'fra'); check('616', 'sov'); check('276', '826');
check('826', 'fra'); check('826', 'ita'); check('826', '840'); check('276', '840');
check('jap', '156'); check('jap', 'sov'); check('jap', '840'); check('jap', '608');
check('jap', 'bri'); check('sov', '840'); check('sov', '792'); check('sov', '616');
check('ita', 'fra'); check('ita', '818'); check('ita', '300'); check('sov', '246');
check('sov', '616'); check('fra', 'spa'); check('156', '496'); check('156', '524');
check('ita', '756'); check('ita', '562'); check('208', '752');
// 伪邻接回归（这些曾经错乱，现在必须为 false）
const checkNo = (a, b) => {
  const ca = out.find(c => c.key === a), cb = out.find(c => c.key === b);
  const hit = ca && cb && ca.adj.includes(b);
  console.log(`${hit ? '✗ BAD!' : '✓'} 无邻接 ${byKey[a] || a} — ${byKey[b] || b}`);
};
checkNo('jap', '231'); checkNo('sov', '598'); checkNo('ita', '332'); checkNo('ita', '442');
checkNo('sov', 'bri');   // 瓦罕走廊：苏联与英属印度无直接边界
checkNo('ita', '140');   // 意大利(利比亚)与中非隔着乍得，不接壤
checkNo('sov', '040'); checkNo('840', '716'); checkNo('156', '404');
// 幽灵 key 检查：邻接里不能出现不在国家表的 key
const allOut = new Set(out.map(c => c.key));
const ghosts = new Set();
for (const c of out) for (const x of c.adj) if (!allOut.has(x)) ghosts.add(x);
console.log((ghosts.size ? '✗ 幽灵key: ' + [...ghosts].join(',') : '✓ 无幽灵key'));
console.log('未纳入元数据(默认值)的国家:', out.filter(c => !META[c.key]).map(c => c.name).join(', '));

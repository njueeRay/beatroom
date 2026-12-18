'use strict';

const DRILL_GROUPS = [
  ['intro', '入门'], ['roll', '滚奏'], ['diddle', '复合手法'], ['flam', '单倚音'],
  ['drag', '双倚音'], ['groove', '常用节奏'], ['fill', '过门'],
];

// Short original grid exercises. Lowercase letters are grace strokes; ! is an accent and ~ is a buzz.
const DRILL_LIBRARY = (() => {
  const introExercises = [
    {
      id: 'quarter', name: '一拍一下', subdivisions: 1, bars: 1, drums: {snare: [0, 1, 2, 3]},
      read: '数「一、二、三、四」，每个数字敲一次军鼓。',
      goal: '循环三轮，每一下都和节拍器对齐。',
    },
    {
      id: 'eighth', name: '一拍两下', subdivisions: 2, bars: 1, drums: {snare: [0, 1, 2, 3, 4, 5, 6, 7]},
      read: '数「一和、二和、三和、四和」，数字和「和」各敲一下。',
      goal: '两下之间的距离听起来一样，循环处也保持均匀。',
    },
    {
      id: 'rests', name: '有停顿也继续数', subdivisions: 1, bars: 2, drums: {snare: [0, 1, 3, 4, 6]},
      read: '照常数「一、二、三、四」。碰到空格只数拍，看到 ● 再打。',
      goal: '休止后在正确的一拍回来，连续三轮。',
    },
    {
      id: 'alternating', name: '左右手交替', subdivisions: 2, bars: 1,
      drums: {snare: [0, 1, 2, 3, 4, 5, 6, 7]}, hands: true,
      read: 'R 是右手，L 是左手。用两只手交替打同一个鼓。',
      goal: '声音和间隔均匀后，换另一只手起手，再练三轮。',
    },
    {
      id: 'groove', name: '四拍基本节奏', subdivisions: 2, bars: 2,
      drums: {hihat: [0, 2, 4, 6, 8, 9, 10, 11, 12, 13, 14, 15], snare: [2, 6, 10, 14], kick: [0, 4, 8, 12]},
      read: '底鼓在一、三，军鼓在二、四。踩镲第一小节一拍一下，第二小节一拍两下。',
      goal: '加快踩镲时，军鼓和底鼓还能照原来的位置落下。',
    },
  ];

  const groups = ['roll', 'diddle', 'flam', 'drag'];
  const mirror = pattern => pattern.replace(/[RLrl]/g, hand => ({R: 'L', L: 'R', r: 'l', l: 'r'})[hand]);
  function rudiment(number, name, english, subdivisions, pattern, goal, {mirrorLead = true} = {}) {
    const phrase = pattern.trim().split(/\s+/);
    const span = Math.ceil(phrase.length / subdivisions) * subdivisions;
    const sequence = [...phrase, ...Array(span - phrase.length).fill('-'),
      ...(mirrorLead ? phrase.map(mirror) : phrase)];
    const technique = Object.fromEntries(sequence.flatMap((token, step) => {
      if (token === '-') return [];
      const [, grace, hand, mark] = /^([lr]*)([LR])([!~]?)$/.exec(token);
      return [[step, {hand, grace: grace.toUpperCase(), accent: mark === '!', buzz: mark === '~'}]];
    }));
    const group = groups[number <= 15 ? 0 : number <= 19 ? 1 : number <= 30 ? 2 : 3];
    const read = {
      roll: '按格内 L/R 击打。双击的两下要清楚，重音稍突出。',
      diddle: '找出连续两格同一只手的地方，慢速打清楚，再把每组首击稍打重。',
      flam: '小写字母轻轻先打，紧接着在拍位上打大写字母。',
      drag: '小写字母是主击前的轻击，连续两个小写字母由同一只手打。',
    }[group];
    return {
      id: `pas-${number}`, number, name, english, group, subdivisions,
      bars: Math.ceil(sequence.length / (4 * subdivisions)),
      drums: {snare: Object.keys(technique).map(Number)}, technique, hands: true, read, goal,
    };
  }

  function countedRoll(number, name, english, pairs, finish) {
    const doubles = Array.from({length: pairs}, (_, index) => index % 2 === 0 ? 'R R' : 'L L');
    return rudiment(number, name, english, 4, [...doubles, finish].join(' '),
      '轻打连续双击，结束的重音要清楚。正反手各打一遍。');
  }

  const rudiments = [
    rudiment(1, '单击滚奏', 'Single Stroke Roll', 4, 'R L R L R L R L', '两手交替，音量和间距一致。'),
    rudiment(2, '四击单击', 'Single Stroke Four', 3, 'R L R L! - -', '前三下平分一拍，第四下落到下一拍。'),
    rudiment(3, '七击单击', 'Single Stroke Seven', 6, 'R L R L R L R! - - - - -', '前六下均匀，最后一下落到下一拍。'),
    rudiment(4, '多次反弹滚奏', 'Multiple Bounce Roll', 2, 'R~ L~ R~ L~', '让每次落棒自然反弹多次，左右手接成一片。示范用短促反弹模拟。'),
    rudiment(5, '三连击滚奏', 'Triple Stroke Roll', 3, 'R R R L L L', '同一只手连打三下，第三下保持清楚。'),
    rudiment(6, '双击开放滚奏', 'Double Stroke Open Roll', 4, 'R R L L R R L L', '把同手双击的第二下打得和第一下一样清楚。'),
    countedRoll(7, '五击滚奏', 'Five Stroke Roll', 2, 'R!'),
    rudiment(8, '六击滚奏', 'Six Stroke Roll', 4, 'R! L L R R L! - -', '两端重，中间两组双击轻而均匀。'),
    countedRoll(9, '七击滚奏', 'Seven Stroke Roll', 3, 'L!'),
    countedRoll(10, '九击滚奏', 'Nine Stroke Roll', 4, 'R!'),
    countedRoll(11, '十击滚奏', 'Ten Stroke Roll', 4, 'R! L!'),
    countedRoll(12, '十一击滚奏', 'Eleven Stroke Roll', 5, 'L!'),
    countedRoll(13, '十三击滚奏', 'Thirteen Stroke Roll', 6, 'R!'),
    countedRoll(14, '十五击滚奏', 'Fifteen Stroke Roll', 7, 'L!'),
    countedRoll(15, '十七击滚奏', 'Seventeen Stroke Roll', 8, 'R!'),
    rudiment(16, '单复合跳', 'Single Paradiddle', 4, 'R! L R R', '连续切换左右起手，保持每四击首击的重音。'),
    rudiment(17, '双复合跳', 'Double Paradiddle', 3, 'R! L R L R R', '每组六下，最后两下同手。'),
    rudiment(18, '三复合跳', 'Triple Paradiddle', 4, 'R! L R L R L R R', '每组八下，最后两下同手。'),
    rudiment(19, '单复合跳接双击', 'Single Paradiddle-diddle', 3, 'R! L R R L L R! L R R L L', '最后两组分别是右手双击和左手双击。'),
    rudiment(20, '单倚音', 'Flam', 1, 'lR', '前面的轻击贴近主击，两次触鼓仍能分辨。'),
    rudiment(21, '三连音单倚音重奏', 'Flam Accent', 3, 'lR! L R', '三连音第一下带倚音并稍重。'),
    rudiment(22, '单倚音接同手轻击', 'Flam Tap', 2, 'lR! R', '带倚音的主击后，用同一只手补一下轻音。'),
    rudiment(23, '第二击重音倚音组合', 'Flamacue', 4, 'lR L! R L lR - - -', '第二颗主音打重，收尾的倚音贴住主音。'),
    rudiment(24, '单倚音复合跳', 'Flam Paradiddle', 4, 'lR! L R R', '复合跳首击加一个轻倚音。'),
    rudiment(25, '单倚音风车手法', 'Single Flammed Mill', 4, 'lR! R L R', '倚音后的第一下与主击同手。'),
    rudiment(26, '单倚音复合跳接双击', 'Flam Paradiddle-diddle', 3, 'lR! L R R L L', '第一下带倚音，后面两组双击打匀。'),
    rudiment(27, '首尾倚音四击', 'Pataflafla', 4, 'lR! L R rL!', '每组第一和第四个主击都带倚音。', {mirrorLead: false}),
    rudiment(28, '瑞士三连音', 'Swiss Army Triplet', 3, 'lR! R L lR! R L', '右手起手是右、右、左，第二下别抢。', {mirrorLead: false}),
    rudiment(29, '反向单倚音接击', 'Inverted Flam Tap', 4, 'lR! L rL! R', '倚音主击后的轻击换另一只手。'),
    rudiment(30, '单倚音接双击', 'Flam Drag', 4, 'lR! - L L R - - -', '保留第一下重音，让中间两下左手更轻。'),
    rudiment(31, '双倚音', 'Drag', 1, 'llR', '两下短而轻的前置击后，主击踩住拍。'),
    rudiment(32, '双倚音接一击', 'Single Drag Tap', 2, 'llR L!', '两下倚音靠近主击，第二个主音强调。'),
    rudiment(33, '两组双倚音接一击', 'Double Drag Tap', 2, 'llR llR L! -', '两次双倚音分开，最后接另一只手。'),
    rudiment(34, '第 25 练习', 'Lesson 25', 4, 'llR L R! -', '双倚音进组，最后一下打重。'),
    rudiment(35, '双击起首复合手法', 'Single Dragadiddle', 4, 'rR! L R R', '第一拍位的右手轻击与主击由同一手完成。'),
    rudiment(36, '双倚音复合跳 1', 'Drag Paradiddle #1', 4, 'R! - llR L R R - -', '重音后接一组带双倚音的复合跳。'),
    rudiment(37, '双倚音复合跳 2', 'Drag Paradiddle #2', 4, 'R! - llR - llR L R R', '重音后打两组双倚音，收尾的两下同手。'),
    rudiment(38, '单 Ratamacue', 'Single Ratamacue', 3, 'llR L R L! - -', '双倚音起手，交替三击后落在重音。'),
    rudiment(39, '双 Ratamacue', 'Double Ratamacue', 3, 'llR - - llR L R L! - -', '加一组双倚音，末击仍对拍。'),
    rudiment(40, '三重 Ratamacue', 'Triple Ratamacue', 3, 'llR - - llR - - llR L R L! - -', '三次双倚音接到末击重音，别抢速度。'),
  ];

  const every = count => Array.from({length: count}, (_, step) => step);
  const kit = (id, name, english, subdivisions, drums, read, goal, extra = {}) =>
    ({id, name, english, group: 'groove', subdivisions, bars: 1, drums, read, goal, ...extra});
  const grooves = [
    kit('pop-eighth', '流行 / 摇滚八分 · 基础节奏型 01', 'Pop Rock', 2, {hihat: every(8), snare: [2, 6], kick: [0, 4]}, '踩镲数「一和二和三和四和」，底鼓在 1、3，军鼓在 2、4。', '连续四轮稳住底鼓和军鼓。'),
    kit('basic-02', '基础节奏型 02 · 提前半拍接底鼓', 'Basic 02', 2, {hihat: every(8), snare: [2, 6], kick: [0, 3, 4]}, '第 2 拍的和接第 3 拍，右脚连踩两下。', '先慢练四轮，再尝试 80 BPM，回到第一拍时不要抢拍。'),
    kit('basic-03', '基础节奏型 03 · 第一、三拍连踩', 'Basic 03', 2, {hihat: every(8), snare: [2, 6], kick: [0, 1, 4, 5]}, '数「一和二和三和四和」，一和、三和各踩两下，二、四打军鼓。', '慢练到 80 BPM，第二脚别挤到军鼓上。'),
    kit('basic-04', '基础节奏型 04 · 提前一格接底鼓', 'Basic 04', 4, {hihat: every(8).map(i => i * 2), snare: [4, 12], kick: [0, 7, 8]}, '把第二拍分四格，在最后一格和下一拍连踩。', '先慢练四轮，再尝试 80 BPM，回到第一拍时不要抢拍。'),
    kit('basic-05', '基础节奏型 05 · 第三拍后半拍', 'Basic 05', 2, {hihat: every(8), snare: [2, 6], kick: [0, 5]}, '第三拍正拍只打镲，等到和再踩底鼓。', '先慢练四轮，再尝试 80 BPM，回到第一拍时不要抢拍。'),
    kit('basic-06', '基础节奏型 06 · 末尾接回第一拍', 'Basic 06', 2, {hihat: every(8), snare: [2, 6], kick: [0, 7]}, '第四拍军鼓后加底鼓，再踩下一轮第一拍。', '先慢练四轮，再尝试 80 BPM，回到第一拍时不要抢拍。'),
    kit('basic-07', '基础节奏型 07 · 反拍踩镲', 'Basic 07', 2, {hihat: [1, 3, 5, 7], snare: [2, 6], kick: [0, 4]}, '数字打鼓，和打镲，手脚轮流。', '先慢练四轮，再尝试 80 BPM，回到第一拍时不要抢拍。'),
    kit('basic-08', '基础节奏型 08 · 军鼓正拍，底鼓反拍', 'Basic 08', 2, {hihat: every(8), snare: [0, 2, 4, 6], kick: [1, 3, 5, 7]}, '每个数字打军鼓，每个「和」踩底鼓。踩镲八下不停。', '先练军鼓和底鼓交替，再加踩镲，目标 80 BPM。'),
    kit('basic-09', '基础节奏型 09 · 军鼓放在反拍', 'Basic 09', 2, {hihat: [0, 2, 4, 6], snare: [1, 5], kick: [0, 2, 4, 6]}, '每拍镲和底鼓一起，第一和第三拍的和打军鼓。', '先慢练四轮，再尝试 80 BPM，回到第一拍时不要抢拍。'),
    kit('pop-sync', '流行切分底鼓', 'Syncopated Pop', 2, {hihat: every(8), snare: [2, 6], kick: [0, 3, 4, 7]}, '把第 2、4 拍的「和」也踩上底鼓。', '脚加密时，军鼓仍在 2、4 拍。'),
    kit('four-floor', '四踩底鼓', 'Four on the Floor / Disco', 2, {hihat: [1, 3, 5, 7], snare: [2, 6], kick: [0, 2, 4, 6]}, '底鼓每拍一下，踩镲只打每拍的「和」。', '脚四下和拍，手的反拍均匀。'),
    kit('half-time', '半拍感摇滚', 'Half-Time Rock', 2, {hihat: every(8), snare: [4], kick: [0, 3, 6]}, '军鼓改落第 3 拍，数拍速度照旧。', '以同样的速度做出更宽松的律动。'),
    kit('double-time', '双倍拍感摇滚', 'Double-Time Rock', 2, {hihat: [0, 2, 4, 6], snare: [1, 3, 5, 7], kick: [0, 2, 4, 6]}, '每个数字踩底鼓，每个「和」打军鼓。', '手脚保持轮流，节拍器每拍照旧。'),
    kit('shuffle', '布鲁斯 Shuffle', 'Blues Shuffle', 3, {hihat: [0, 2, 3, 5, 6, 8, 9, 11], snare: [3, 9], kick: [0, 6]}, '每拍想成三格，踩镲只打第一和第三格。', '听出长短交替，同时保持 2、4 拍的军鼓。'),
    kit('half-shuffle', '半拍感 Shuffle', 'Half-Time Shuffle', 3, {hihat: [0, 2, 3, 5, 6, 8, 9, 11], snare: [6], kick: [0, 5, 9]}, '保留长短踩镲，把军鼓放到第 3 拍。', '先练主击和脚，再考虑加轻音。'),
    kit('funk', '放克十六分切分', 'Sixteenth Funk', 4, {hihat: every(16), snare: [4, 12], kick: [0, 3, 8, 10, 15]}, '数字是正拍，每拍四格。先数拍，再加入落在中间格的底鼓。', '切分脚点前后的踩镲仍均匀。'),
    kit('jazz-swing', '爵士 Swing 镲型', 'Jazz Swing Ride', 3, {cymbal: [0, 3, 5, 6, 9, 11], pedal: [3, 9]}, '叮叮镲跟着正拍，2、4 拍多一下尾格，同时脚踩镲。', '第 2、4 拍的脚镲稳定，镲尾自然。'),
    kit('reggae', '雷鬼 One Drop', 'Reggae One Drop', 2, {hihat: every(8), kick: [4], rim: [4]}, '第 3 拍底鼓与边击同响，其余留空间。', '连续几轮都能忍住第 1 拍的底鼓。'),
    kit('bossa', '巴萨诺瓦入门', 'Bossa Nova', 2, {hihat: every(16), rim: [0, 3, 6, 10, 13], kick: [0, 3, 4, 7, 8, 11, 12, 15]}, '先练底鼓的正拍和提前量，再加跨两小节的边击。', '两小节接回去时仍维持平稳。', {bars: 2}),
    kit('waltz', '三拍华尔兹', '3/4 Waltz', 2, {hihat: [0, 2, 4], kick: [0], rim: [2, 4]}, '数 1、2、3，第一拍踩底鼓，后两拍打边击。', '循环接头仍清楚听到每小节的第 1 拍。', {beats: 3, meter: '3/4'}),
    kit('ballad', '六八拍抒情', '6/8 Ballad', 3, {hihat: every(6), snare: [3], kick: [0]}, '六格数成「一二三、四五六」，底鼓落在一，军鼓落在四。BPM 按两大拍算。', '鼓声稳定撑住两组各三格。', {beats: 2, meter: '6/8'}),
    kit('songo-intro', '拉丁反拍入门', 'Latin Syncopation', 2, {cymbal: [0, 2, 4, 6], rim: [1, 4, 7], kick: [0, 3, 6]}, '先数四个正拍，再把边击加进中间的空隙。', '镲保持正拍，边击不靠正拍兜底。'),
  ];

  const fills = [
    kit('fill-one', '一拍过门 · 两下军鼓', 'One-Beat Fill', 2, {hihat: [0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15], snare: [2, 6, 7, 10, 14], kick: [0, 4, 8, 12]}, '第一小节第 4 拍军鼓两下，下一小节第 1 拍回底鼓。', '连续三轮都能落稳下一小节首拍。', {bars: 2, group: 'fill'}),
    kit('fill-toms', '一拍过门 · 军鼓到通鼓', 'Snare to Tom Fill', 2, {hihat: [0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15], snare: [2, 6, 10, 14], tom: [7], kick: [0, 4, 8, 12]}, '数「四、和」时依次打军鼓和通鼓，下一拍回底鼓。', '换鼓件时拍子不变。', {bars: 2, group: 'fill'}),
    kit('fill-sixteenth', '一拍过门 · 四个十六分', 'Sixteenth Fill', 4, {hihat: [0, 2, 4, 6, 8, 10, 16, 18, 20, 22, 24, 26, 28, 30], snare: [4, 12, 13, 20, 28], tom: [14, 15], kick: [0, 8, 16, 24]}, '第 4 拍均分四格，前两下军鼓，后两下通鼓。', '四下之间一样长，下一小节照常。', {bars: 2, group: 'fill'}),
    kit('fill-triplet', '两拍过门 · 三连音移动', 'Triplet Fill', 3, {hihat: [0, 2, 3, 5, 12, 14, 15, 17, 18, 20, 21, 23], snare: [3, 6, 7, 8, 15, 21], tom: [9, 10, 11], kick: [0, 12, 18]}, '第 3 拍在军鼓打三下，第 4 拍在通鼓打三下。', '总共六下打完，下一拍回到底鼓。', {bars: 2, group: 'fill'}),
  ];

  return [...introExercises.map(item => ({...item, group: 'intro'})), ...grooves, ...fills, ...rudiments];
})();

// Shared by the catalogue and the short practice window. Suggested limbs never edit a song.
const DRILL_PARTS = {
  hihat: '踩镲', snare: '军鼓', kick: '底鼓', tom: '通鼓', cymbal: '叮叮镲', rim: '军鼓边击', pedal: '脚踩镲',
};

function drillActions(exercise, step, lead = 'R') {
  const {drums, subdivisions} = exercise;
  const fillStart = (exercise.id === 'fill-triplet' ? 2 : 3) * subdivisions;
  const opposite = side => side === 'R' ? 'L' : 'R';
  const actions = [];
  for (const [id, steps] of Object.entries(drums)) {
    if (!steps.includes(step)) continue;
    let limb;
    if (id === 'kick' || id === 'pedal') limb = '脚';
    else if (exercise.technique) {
      const hand = exercise.technique[step].hand;
      limb = lead === 'R' ? hand : opposite(hand);
    } else if (exercise.group === 'fill' && step >= fillStart && step < 4 * subdivisions) {
      limb = (step - fillStart) % 2 ? opposite(lead) : lead;
    } else if (Object.keys(drums).length === 1) {
      limb = steps.indexOf(step) % 2 ? opposite(lead) : lead;
    } else limb = id === 'hihat' || id === 'cymbal' ? lead : opposite(lead);
    const side = {R: '右手', L: '左手', 脚: id === 'kick' ? '右脚踩' : '左脚踩'}[limb];
    actions.push({id, limb, side});
  }
  return actions;
}

// The same count is spoken over the grid and the short passage from a song.
function drillCount(exercise, step) {
  const n = exercise.subdivisions;
  const index = step % ((exercise.beats ?? 4) * n);
  if (exercise.meter === '6/8') return String(index + 1);
  const part = index % n;
  if (!part) return String(1 + Math.floor(index / n));
  return ({2:['和'], 3:['哒','哒'], 4:['e','和','a'], 6:['哒','哒','和','哒','哒']})[n][part - 1];
}

// One exercise can solve several problems. Keep catalogue IDs and saved groups stable.
const DRILL_FOCUS = [
  ['pulse', '跟不上拍子', '拍子不稳 节拍 节奏不稳 赶拍 抢拍 丢拍 休止 停顿 数拍',
    item => ['quarter', 'eighth', 'rests'].includes(item.id)],
  ['balance', '左右手不均匀', '左右手不协调 左手弱 右手弱 连打 双击 轻重 交替 反弹',
    item => item.id === 'alternating' || ['roll', 'diddle'].includes(item.group)],
  ['feet', '手脚配不上', '手脚不协调 手脚配合 手脚分离 底鼓不稳 脚跟不上 肢体独立',
    item => !!item.drums.kick || !!item.drums.pedal],
  ['landing', '加花后接不回来', '加花 过门接首拍 换鼓 回拍 接回第一拍 回主歌',
    item => item.group === 'fill'],
  ['feel', '切分和摇摆不稳', '反拍 切分音 弱拍 长短 摇摆 后半拍',
    item => ['pop-sync', 'shuffle', 'half-shuffle', 'funk', 'jazz-swing', 'songo-intro', 'bossa'].includes(item.id)],
  ['grace', '轻重音分不开', '装饰音 弱音 轻击 倚音 重音',
    item => ['flam', 'drag'].includes(item.group)],
];

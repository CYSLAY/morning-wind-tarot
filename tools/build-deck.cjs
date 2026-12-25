// Run with Node, jszip and sharp installed. An optional argument overrides the ZIP path.
// Metadata is kept here so that rebuilding never depends on the original temporary files.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const JSZip = require('jszip');
const sharp = require('sharp');

const root = path.resolve(__dirname, '..');
const archive = process.argv[2] || path.join(root,
  '牌面样稿/晨风/晨风塔罗-星轨版-v3.5/晨风塔罗-星轨版-v3.5-78张PNG.zip');
const web = path.join(root, 'web');
const cards = path.join(web, 'cards');
const two = n => String(n).padStart(2, '0');
const numbers = '零 一 二 三 四 五 六 七 八 九 十 十一 十二 十三 十四 十五 十六 十七 十八 十九 二十 二十一'.split(' ');
const roman = '0 I II III IV V VI VII VIII IX X XI XII XIII XIV XV XVI XVII XVIII XIX XX XXI'.split(' ');
const majors = [
  ['愚者', 'THE FOOL', 'yz yuzhe 愚人'],
  ['魔术师', 'THE MAGICIAN', 'mss moshushi 魔法师'],
  ['女祭司', 'THE HIGH PRIESTESS', 'njs nvjisi 女祭师 女教皇'],
  ['皇后', 'THE EMPRESS', 'hh huanghou 女皇'],
  ['皇帝', 'THE EMPEROR', 'hd huangdi'],
  ['教皇', 'THE HIEROPHANT', 'jh jiaohuang 教宗 大祭司'],
  ['恋人', 'THE LOVERS', 'lr lianren 情人'],
  ['战车', 'THE CHARIOT', 'zc zhanche'],
  ['力量', 'STRENGTH', 'll liliang'],
  ['隐者', 'THE HERMIT', 'yz yinzhe 隐士'],
  ['命运之轮', 'WHEEL OF FORTUNE', 'myzl mingyunzhilun 命运轮'],
  ['正义', 'JUSTICE', 'zy zhengyi'],
  ['倒吊人', 'THE HANGED MAN', 'ddr daodiaoren 吊人 倒悬者'],
  ['死神', 'DEATH', 'ss sishen 死亡'],
  ['节制', 'TEMPERANCE', 'jz jiezhi 调和'],
  ['恶魔', 'THE DEVIL', 'em emo 魔鬼'],
  ['高塔', 'THE TOWER', 'gt gaota 塔楼'],
  ['星星', 'THE STAR', 'xx xingxing 星辰'],
  ['月亮', 'THE MOON', 'yl yueliang 月光'],
  ['太阳', 'THE SUN', 'ty taiyang'],
  ['审判', 'JUDGEMENT', 'sp shenpan 审判者 judgment'],
  ['世界', 'THE WORLD', 'sj shijie'],
];
const suits = [
  ['W', '权杖', 'WANDS', 'qz', 'quanzhang', '棍棒'],
  ['C', '圣杯', 'CUPS', 'sb', 'shengbei', '杯'],
  ['S', '宝剑', 'SWORDS', 'bj', 'baojian', '剑'],
  ['P', '星币', 'PENTACLES', 'xb', 'xingbi', '钱币 金币 星盘 coins'],
];
const ranks = [
  ['王牌', 'ACE', 'wp', 'wangpai', '一 首牌 A ace'],
  ['二', 'TWO', 'er'], ['三', 'THREE', 'san'], ['四', 'FOUR', 'si'],
  ['五', 'FIVE', 'wu'], ['六', 'SIX', 'liu'], ['七', 'SEVEN', 'qi'],
  ['八', 'EIGHT', 'ba'], ['九', 'NINE', 'jiu'], ['十', 'TEN', 'shi'],
  ['侍从', 'PAGE', 'sc', 'shicong', '侍者 随从 侍童 侍卫'],
  ['骑士', 'KNIGHT', 'qs', 'qishi', '骑兵 骑手'],
  ['王后', 'QUEEN', 'wh', 'wanghou', '皇后 女王 女皇'],
  ['国王', 'KING', 'gw', 'guowang', '君王 王'],
];
function catalog() {
  const deck = majors.map(([title, en, words], i) => ({
    id: 'M' + two(i), title, en, num: roman[i], group: '大阿卡纳',
    aliases: [title, words, '大牌 主牌 大秘仪', i, numbers[i], i+'号'].join(' '),
  }));
  for (const [prefix, group, suit, initials, pinyin, alternatives] of suits) {
    ranks.forEach(([rank, en, short, syllables = short, names = ''], index) => {
      const i = index + 1;
      const title = group + rank;
      const terms = [rank, String(i), numbers[i], ...names.split(' ').filter(Boolean)];
      const aliases = new Set([title, '小阿卡纳 小牌', initials+i, pinyin+i,
        initials+short, pinyin+syllables, group+en, rank+group]);
      if (i === 1) aliases.add(initials+'1 '+pinyin+'yi '+initials+'a '+initials+'sp');
      if (i === 13) aliases.add(initials+'hh '+initials+'nw '+pinyin+'huanghou');
      if (i > 10) aliases.add('宫廷牌');
      for (const word of [group, ...alternatives.split(' ')]) {
        for (const term of terms) aliases.add(word + term);
      }
      deck.push({ id: prefix + two(i), title, en: en+' OF '+suit,
        num: i <= 10 ? roman[i] : ['P','KN','Q','K'][i-11],
        group, aliases: [...aliases].join(' ') });
    });
  }
  return deck;
}

function checkSize(info, width, height) {
  assert.equal(info.width, width);
  assert.equal(info.height, height);
  assert.equal(info.channels, 4);
}

async function makeCard(id, source) {
  const png = await source.async('nodebuffer');
  const image = sharp(png);
  checkSize(await image.metadata(), 916, 1717);
  const [full, thumb] = await Promise.all([
    image.clone().webp({lossless:true, effort:2}).toBuffer(),
    image.clone().resize(256).webp({quality:88, alphaQuality:100, smartSubsample:true}).toBuffer(),
  ]);
  // Verify all visible channel values. WebP may clear RGB in fully transparent pixels.
  const [original, rendered, small] = await Promise.all([png, full, thumb].map(bytes =>
    sharp(bytes).raw().toBuffer({ resolveWithObject:true })));
  checkSize(rendered.info, 916, 1717);
  checkSize(small.info, 256, 480);
  assert.equal(small.data[3], 0);
  const a = original.data, b = rendered.data;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i+3] !== b[i+3] || (a[i+3] &&
        (a[i] !== b[i] || a[i+1] !== b[i+1] || a[i+2] !== b[i+2]))) {
      throw new Error(id+' differs from the supplied image at pixel '+i/4);
    }
  }
  await Promise.all([fs.writeFile(path.join(cards,id+'.webp'),full),
    fs.writeFile(path.join(cards,'thumb',id+'.webp'),thumb)]);
}

async function main() {
  const zip = await JSZip.loadAsync(await fs.readFile(archive), {checkCRC32:true});
  const deck = catalog();
  assert.equal(new Set(deck.map(c => c.id)).size, 78);
  const images = zip.file(/\.png$/i);
  assert.equal(images.length, deck.length);
  const flat = images.every(file => !file.name.includes('/'));
  const groups = ['大阿卡纳', ...suits.map(s => s[1])];
  const jobs = deck.map(({id,title,group}) => {
    const name = flat ? id+'-'+title+'.png'
      : two(groups.indexOf(group)+1)+'-'+group+'/'+id.slice(1)+'-'+title+'.png';
    const source = zip.file(name);
    assert(source, 'Missing '+name);
    return {id, source};
  });
  await fs.mkdir(path.join(cards,'thumb'), {recursive:true});
  jobs.unshift(...jobs.splice(18, 1)); // Moon first for the initial diary entry.
  async function worker() {
    while (jobs.length) {
      const {id, source} = jobs.shift();
      await makeCard(id, source);
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  const contents = '// Generated by tools/build-deck.cjs\nwindow.DECK = [\n'
    +deck.map(card => '  '+JSON.stringify(card)).join(',\n')+'\n];\n';
  await fs.writeFile(path.join(web, 'deck.js'), contents);
  console.log('78 cards verified against ZIP. Lossless RGBA 916 × 1717 and thumbnails 256 × 480.');
}
main().catch(err => { console.error(err); process.exitCode = 1; });

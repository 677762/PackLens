// 仅用于生成可复现的自有样例与测试夹具。测试包完全由本地数据构成。
import { deflateRawSync, deflateSync, crc32 } from 'node:zlib';

export function makeZip(list, {comment = '', offset = 0} = {}) {
  const local = [], table = [];
  let pos = offset;
  for (const item of list) {
    const {path, data, method = 0, flags = 0x800, mode = 0} = item;
    const name = Buffer.from(path);
    const bytes = Buffer.from(data);
    const raw = method === 8 ? deflateRawSync(bytes) : bytes;
    const crc = crc32(bytes);
    const a = Buffer.alloc(30), b = Buffer.alloc(46);
    a.writeUInt32LE(0x04034b50);
    b.writeUInt32LE(0x02014b50);
    b.writeUInt16LE(0x314, 4);
    a.writeUInt16LE(20, 4);
    a.writeUInt16LE(flags, 6);
    a.writeUInt16LE(method, 8);
    a.writeUInt16LE(0x5821, 12);
    a.writeUInt32LE(crc, 14);
    a.writeUInt32LE(raw.length, 18);
    a.writeUInt32LE(item.fakeSize ?? bytes.length, 22);
    a.writeUInt16LE(name.length, 26);
    a.copy(b, 6, 4);
    b.writeUInt32LE(mode * 65536, 38);
    b.writeUInt32LE(pos, 42);
    if (flags & 8) a.fill(0,14,26);
    local.push(a, name, raw);
    table.push(b, name);
    pos += 30 + name.length + raw.length;
    if (flags & 8) {
      const desc = Buffer.alloc(16);
      desc.writeUInt32LE(0x08074b50);
      desc.writeUInt32LE(crc, 4);
      desc.writeUInt32LE(raw.length, 8);
      desc.writeUInt32LE(bytes.length, 12);
      local.push(desc); pos += desc.length;
    }
  }
  const dir = Buffer.concat(table), end = Buffer.alloc(22), tail = Buffer.from(comment);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(list.length, 8);
  end.writeUInt16LE(list.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(pos, 16);
  end.writeUInt16LE(tail.length, 20);
  return Buffer.concat([...local, dir, end, tail]);
}

// 32 位 RGBA 像素图。用同一份像素数据检查打包、导出、图片预览。
function sprite() {
  const rows = [
    '........................',
    '.......############.....',
    '.....##yyyyyyyyyyyy##...',
    '....#yggooooooooogggy#..',
    '...#ywgorrrrrrrrrogwgy#.',
    '...#yggorooooooorogggy#.',
    '...#yggooooooooooogggy#.',
    '...#gggrrrrrrrrrrrgggg#.',
    '...####################.',
    '...#gyyyyy#######yyygg#.',
    '...#ooooo#ywwwwyg#ooog#.',
    '...######gyy###yg######.',
    '...#ggooogy#bbb#groogb#.',
    '...#gyorrgyy#b#ygroooy#.',
    '...#gyoooo#ggggg#ooooy#.',
    '...#ggorrro#####orrrgg#.',
    '...#yggooooooooooooggy#.',
    '...#ggg############ggg#.',
    '....###............###..',
    '........................'
  ];
  const colors = {'.':0,'#':0x242043ff, y:0xffcd45ff, w:0xfff7b1ff,
    o:0xee773bff, r:0xa94339ff, g:0xe49827ff, b:0x502955ff};
  const w=rows[0].length, h=rows.length, raw=Buffer.alloc(h*(w*4+1));
  rows.forEach((row,y)=>{
    if (row.length !== w) throw Error('sprite width');
    [...row].forEach((c,x)=>raw.writeUInt32BE(colors[c], y*(w*4+1)+1+x*4));
  });
  function chunk(tag,data) {
    const part = Buffer.concat([Buffer.from(tag),data]);
    const size = Buffer.alloc(4), crc = Buffer.alloc(4);
    size.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(part));
    return Buffer.concat([size,part,crc]);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w); head.writeUInt32BE(h,4); head[8]=8; head[9]=6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',head),
    chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
function chime() {
  const rate=16000, length=rate/2, data=Buffer.alloc(44+length*2);
  data.write('RIFF'); data.writeUInt32LE(data.length-8,4); data.write('WAVEfmt ',8);
  data.writeUInt32LE(16,16); data.writeUInt16LE(1,20); data.writeUInt16LE(1,22);
  data.writeUInt32LE(rate,24); data.writeUInt32LE(rate*2,28);
  data.writeUInt16LE(2,32); data.writeUInt16LE(16,34); data.write('data',36);
  data.writeUInt32LE(length*2,40);
  for(let i=0;i<length;i++) {
    const t=i/rate;
    const note = (f,s) => s < 0 ? 0 : Math.sin(Math.PI*2*f*s)*Math.exp(-12*s)*Math.min(1,400*s);
    data.writeInt16LE(Math.round(9000*(note(784,t)+note(1174.66,t-.11))),44+2*i);
  }
  return data;
}
export function example() {
  const cover = sprite();
  const records = [
    {path:'sprites/宝箱.png', data:cover},
    {path:'levels/海风港.json', method:8, data:JSON.stringify({
      id:'harbor_01', name:'海风港', spawn:[4,7], chest:{position:[9,3], item:'风铃', count:1}
    }, null, 2)},
    {path:'audio/拾取.wav', method:8, data:chime()},
    {path:'dialogue/向导.txt', method:8, data:'向导：你听，码头的风铃又响了。\n\n顺着木桥走到尽头，打开那只金色宝箱。\n里面的风铃能唤来回港的小船。'}
  ];
  const zip = makeZip(records);
  return {cover, records, zip, file:Buffer.concat([cover,zip])};
}

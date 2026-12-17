import { check, PackError, readRange, view, matches, crc32 } from '../core/bytes.js';

// ZIP32：末尾是 22 字节目录结束记录（EOCD）和最多 65535 字节的注释。
// 不扫描整个文件中的 PK 字符串，避免把游戏素材内部的随机字节误当成包头。
async function probe({file, head}) {
  const start = Math.max(0, file.size - 65557);
  const tail = await readRange(file, start, file.size - start);
  const v = view(tail);
  for (let i = tail.length - 22; i >= 0; i--) {
    if (v.getUint32(i, true) !== 0x06054b50) continue;
    if (i + 22 + v.getUint16(i + 20, true) !== tail.length) continue;
    const u16 = n => v.getUint16(i+n, true);
    const u32 = n => v.getUint32(i+n, true);
    return {at: start+i, disk: u16(4), directoryDisk: u16(6),
      here: u16(8), count: u16(10), length: u32(12), offset: u32(16)};
  }
  if (matches(head,[80,75,3,4]) || matches(head,[80,75,5,6])) {
    throw new PackError('INCOMPLETE', '找到了 ZIP 文件头，但末尾目录不完整。请检查下载或分卷。');
  }
  return null;
}
function decodeName(bytes, utf8) {
  try { return new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
  catch {
    if (!utf8) {
      try { return new TextDecoder('gb18030', {fatal:true}).decode(bytes); } catch {}
    }
    throw new PackError('NAME', '无法识别包内文件名编码。');
  }
}
async function open({file, limits}, end) {
  check(end.count !== 65535 && end.offset !== 0xffffffff && end.length !== 0xffffffff,
    'ZIP64', '此版本暂不支持 ZIP64。');
  check(end.disk === 0 && end.directoryDisk === 0 && end.here === end.count,
    'SPLIT', '此版本暂不支持分卷 ZIP。');
  check(end.count <= limits.entries && end.length <= limits.directory,
    'LIMIT', '目录超过 3,000 项或 4 MiB 的限制。');
  const directory = end.at - end.length;
  // 例：一张 500 字节的图片后拼接独立 ZIP，目录内的偏移仍从 ZIP 的 0 开始计数。
  const base = directory - end.offset;
  check(base >= 0 && end.count * 46 <= end.length, 'DIRECTORY', 'ZIP 目录位置或数量不正确。');
  check(end.count || (end.length === 0 && end.offset === 0), 'DIRECTORY', '空包目录异常。');
  const bytes = await readRange(file, directory, end.length);
  const dv = view(bytes);
  let p = 0, prefix = directory;
  const records = [];
  for (let i = 0; i < end.count; i++) {
    const u16 = n => dv.getUint16(p+n, true);
    const u32 = n => dv.getUint32(p+n, true);
    check(p + 46 <= bytes.length && u32(0) === 0x02014b50, 'DIRECTORY', 'ZIP 目录条目损坏。');
    const flags = u16(8), method = u16(10), crc = u32(16), packed = u32(20), size = u32(24);
    const n = u16(28), next = p + 46 + n + u16(30) + u16(32);
    check(u16(34) === 0, 'SPLIT', '条目指向另一个分卷。');
    check(size !== 0xffffffff && packed !== 0xffffffff && u32(42) !== 0xffffffff,
      'ZIP64', '目录中含有 ZIP64 条目。');
    check(n > 0 && n <= limits.name && next <= bytes.length, 'DIRECTORY', '目录名称或长度异常。');
    const rawName = bytes.subarray(p+46, p+46+n);
    const path = decodeName(rawName, flags & 0x800);
    const at = base + u32(42);
    check(at + 30 + n + packed <= directory, 'RANGE', '文件数据与目录重叠或已截断。');
    prefix = Math.min(at, prefix);
    const mode = u32(38) >>> 28;
    if (!path.endsWith('/')) {
      records.push({path, size, packed, at, rawName, method, flags, crc,
        link: mode !== 0 && mode !== 8, encrypted: Boolean(flags & 0x41),
        unsupported: method !== 0 && method !== 8 ? '不支持的压缩方法' : ''});
    }
    p = next;
  }
  check(p === bytes.length, 'DIRECTORY', '目录长度与条目不匹配。');
  return {kind:'archive', format:'ZIP', checksum:'CRC32', records, prefix,
    read: record => readItem(file, record, directory, limits)};
}

async function readItem(file, r, directory, limits) {
  const local = view(await readRange(file, r.at, 30));
  const u16 = n => local.getUint16(n, true);
  check(local.getUint32(0,true) === 0x04034b50 && u16(6) === r.flags &&
    u16(8) === r.method && u16(26) === r.rawName.length,
    'HEADER', '本地文件头与目录不符。');
  if (!(r.flags & 8)) {
    check(local.getUint32(14,true) === r.crc && local.getUint32(18,true) === r.packed &&
      local.getUint32(22,true) === r.size, 'HEADER', '校验值或长度与目录不符。');
  }
  const offset = r.at + 30 + u16(26) + u16(28);
  check(offset + r.packed <= directory, 'RANGE', '文件数据越界。');
  check(matches(await readRange(file, r.at+30, r.rawName.length), r.rawName),
    'HEADER', '本地文件名与目录不符。');
  let data;
  if (r.method === 0) {
    check(r.size === r.packed, 'SIZE', '未压缩条目大小不一致。');
    data = await readRange(file, offset, r.packed);
  } else {
    let inflater;
    try { inflater = new DecompressionStream('deflate-raw'); }
    catch { throw new PackError('BROWSER', '当前环境无法解压 Deflate，请使用新版浏览器。'); }
    const reader = file.slice(offset, offset+r.packed).stream().pipeThrough(inflater).getReader();
    data = new Uint8Array(r.size);
    let written = 0;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        check(written + value.length <= Math.min(r.size, limits.item), 'SIZE', '解压输出过大，已停止。');
        data.set(value, written);
        written += value.length;
      }
      check(written === r.size, 'SIZE', '解压长度不足。');
    } catch (err) {
      await reader.cancel().catch(() => {});
      if (err instanceof PackError) throw err;
      throw new PackError('DEFLATE', '压缩数据不完整或已损坏。');
    } finally { reader.releaseLock(); }
  }
  check(crc32(data) === r.crc, 'CRC', 'CRC32 校验失败，已停止导出。');
  return data;
}
export const zip = { id: 'zip', probe, open };

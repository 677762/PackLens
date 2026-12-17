import { check, readRange } from './bytes.js';
import { blockReason, readableName, limits } from './policy.js';
import { zip } from '../formats/zip.js';
import { hints, signatureOf } from '../formats/signatures.js';

// 按可信程度排列，先试结构解析，再试文件头提示，也可以由调用方注入适配器。
export const formats = Object.freeze([zip, hints]);
export async function inspect(file, adapters = formats) {
  check(file?.size > 0, 'EMPTY', '文件为空，请重新选择。');
  const head = await readRange(file, 0, Math.min(32, file.size));
  const ctx = {file, head, limits};
  for (const adapter of adapters) {
    const match = await adapter.probe(ctx);
    if (!match) continue;
    const opened = await adapter.open(ctx, match);
    if (opened.kind === 'hint') return opened;
    const records = opened.records;
    check(opened.kind === 'archive' && Array.isArray(records) && typeof opened.read === 'function',
      'ADAPTER', '适配器返回的目录不完整。');
    check(records.every(r => r && typeof r.path === 'string' &&
      Number.isSafeInteger(r.size) && r.size >= 0 && Number.isSafeInteger(r.packed) && r.packed >= 0),
      'ADAPTER', '适配器未提供有效的条目大小和路径。');
    check(records.length <= limits.entries, 'LIMIT', '文件数量超过限制。');
    const entries = records.map((r, id) => Object.freeze({
      id, path: readableName(r.path), size: r.size, packed: r.packed,
      reason: blockReason(r)
    }));
    const prefix = opened.prefix || 0;
    return Object.freeze({
      kind: 'archive', format: opened.format, prefix, checksum: opened.checksum || '',
      carrier: prefix ? signatureOf(head) : '',
      entries: Object.freeze(entries),
      async read(id) {
        check(Number.isInteger(id) && id >= 0 && id < entries.length,
          'ENTRY', '找不到所选资源。');
        check(!entries[id].reason, 'BLOCKED', '无法读取该项，原因是' + entries[id].reason + '。');
        const data = await opened.read(records[id]);
        check(data instanceof Uint8Array && data.byteLength === entries[id].size,
          'SIZE', '解压后的大小与目录不符。');
        return data;
      }
    });
  }
  return {kind: 'unknown', format: '', message: '没有找到可识别的资源包结构。请检查文件是否完整，或使用对应游戏的资源工具。'};
}

import { matches } from '../core/bytes.js';

const signatures = [
  ['7z', [55,122,188,175,39,28]],
  ['RAR 5', [82,97,114,33,26,7,1,0]],
  ['RAR 4', [82,97,114,33,26,7,0]],
  ['UnityFS', [85,110,105,116,121,70,83,0]],
  ['PNG', [137,80,78,71,13,10,26,10]],
  ['JPEG', [255,216,255]]
];
export function signatureOf(head) {
  return signatures.find(([, magic]) => matches(head, magic))?.[0] || '';
}
// 仅用于给出线索。完整解包适配器在它之前尝试。
export const hints = {
  id: 'hints',
  probe({head}) { return signatureOf(head); },
  open(ctx, format) {
    const image = format === 'PNG' || format === 'JPEG';
    return {
      kind: 'hint', format,
      message: image ? '识别到图片文件头，未找到可读取的 ZIP 目录。'
        : '文件头符合 ' + format + ' 特征。当前版本只识别此格式，暂时无法列出文件。'
    };
  }
};

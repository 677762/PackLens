// 教学用的小格式。开头 4 字节是 TXT1，后面全是一个 UTF-8 文本。
// 不在默认注册表中。运行 tests/adapter.test.mjs 可查看完整调用。
import { check, matches, readRange } from '../src/core/bytes.js';

export const txt1 = {
  id: 'txt1',
  probe({head}) {
    return matches(head, [0x54,0x58,0x54,0x31]);
  },
  open({file, limits}) {
    const size = file.size - 4;
    check(size > 0 && size <= limits.item, 'LIMIT', '样例文本为空或过大。');
    return {
      kind: 'archive', format: 'TXT1',
      records: [{path:'dialogue/开场.txt', size, packed:size}],
      read(record) { return readRange(file, 4, record.size); }
    };
  }
};

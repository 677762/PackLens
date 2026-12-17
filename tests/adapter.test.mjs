import test from 'node:test';
import assert from 'node:assert/strict';
import { txt1 } from '../docs/example-adapter.js';
import { inspect, formats } from '../src/core/inspect.js';
import { preview } from '../src/viewers/preview.js';

test('独立 TXT1 示例适配器可被注入，并复用文本预览',async()=>{
  const file = new Blob(['TXT1','风铃响了。']);
  assert.equal((await inspect(file)).kind,'unknown');
  const pack = await inspect(file,[txt1, ...formats]);
  assert.equal(pack.format,'TXT1');
  assert.equal(pack.checksum,'');
  const first = pack.entries[0];
  const data = await pack.read(first.id);
  assert.equal(preview(first.path, data).text, '风铃响了。');
});

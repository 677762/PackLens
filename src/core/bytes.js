// 只对请求的范围分配内存。浏览器 File 和 Node Blob 均可使用。
export class PackError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PackError';
    this.code = code;
  }
}
export function check(ok, code, message) {
  if (!ok) throw new PackError(code, message);
}
export async function readRange(file, offset, size) {
  check(Number.isSafeInteger(offset) && Number.isSafeInteger(size) &&
    offset >= 0 && size >= 0 && offset + size <= file.size,
    'RANGE', '数据超出文件范围，文件可能没有下载完整。');
  const data = new Uint8Array(await file.slice(offset, offset + size).arrayBuffer());
  check(data.length === size, 'RANGE', '读取不完整，请重新选择文件。');
  return data;
}
export function view(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
export function matches(data, signature, offset = 0) {
  return signature.every((v, i) => data[offset + i] === v);
}
const crcTable = Uint32Array.from({length: 256}, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});
export function crc32(data) {
  let crc = -1;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

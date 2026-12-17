export const limits = Object.freeze({
  entries: 3000, directory: 4 * 1024 * 1024,
  item: 32 * 1024 * 1024, name: 1024,
  text: 256 * 1024, pixels: 8_000_000, page: 60
});

// 本例只会输出单个扁平文件名，但仍然标记不适合落盘的路径。
export function unsafePath(path) {
  if (!path || path.length > limits.name ||
      /[\\:*?"<>|\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(path)) return true;
  return path.split('/').some(p => !p || p.length > 240 || p.trim() !== p || p === '.' || p === '..' || /[. ]$/.test(p) ||
    /^(con(?:in\$|out\$)?|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i.test(p));
}
export function blockReason(record) {
  if (unsafePath(record.path)) return '路径异常';
  if (record.link) return '链接或特殊文件';
  if (record.encrypted) return '已加密';
  if (Math.max(record.size, record.packed) > limits.item) return '超过 32 MiB';
  return record.unsupported || '';
}
export function readableName(value) {
  return String(value).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '�');
}
export function outputName(path, kind) {
  const leaf = path.split('/').at(-1);
  // 文件类型必须与预览器校验的内容一致。其余文件统一作为二进制数据另存。
  const suffix = {png: '.png', jpeg: '.jpg', webp: '.webp', gif: '.gif', mp3: '.mp3', ogg: '.ogg', wav: '.wav', text: '.txt', json: '.json'}[kind] || '.bin';
  const stem = readableName(leaf).replace(/\.[^.]*$/, '').replace(/[\\/:*?"<>|]/g, '_')
    .replace(/^[. ]+|[. ]+$/g, '').slice(0, 72);
  return (stem && !unsafePath(stem) ? stem : 'resource') + suffix;
}

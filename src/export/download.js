// 单项另存。路径和后缀在 preview() 内统一转换，浏览器决定最终保存位置。
export function downloadFile({blob, name}) {
  const link = document.createElement('a');
  const local = URL.createObjectURL(blob);
  link.href = local;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(local), 30000);
}

import { mediaInfo, mimeType } from './media.js';
import { limits, outputName } from '../core/policy.js';


export function fileKind(path) {
  const ext = path.split('.').at(-1).toLowerCase();
  if (['txt','ini','csv','md','log','xml','yaml','yml'].includes(ext)) return 'text';
  if(ext==='jpg'||ext==='jpe')return 'jpeg';
  if(['png','wav','json','jpeg','gif','webp','ogg','mp3'].includes(ext))return ext;
  if(['zip','rar','7z','mp4','bundle','unity3d','pck','assets','dat'].includes(ext))return 'archive';
  return 'binary';
}
// 原始内容只作为文本或浏览器媒体读取，绝不插入 HTML。
export function preview(path, data) {
  let kind = fileKind(path);
  let text = '', info = '该类型只支持导出为二进制文件。';
  const m=mediaInfo(kind,data);
  if(m){kind=m.kind;info=m.info;} else if (kind === 'text' || kind === 'json') {
    if (data.length <= limits.text) {
      try {
        text = new TextDecoder('utf-8',{fatal:true}).decode(data);
        if (text.includes('\0')) throw new Error();
        info = 'UTF-8';
        if (kind === 'json') {
          try { JSON.parse(text); } catch { kind = 'text'; info = '按文本显示，JSON 语法有误'; }
        }
      } catch { kind = 'binary'; info = '无法按 UTF-8 文本预览。'; }
    } else { kind = 'binary'; info = '文本超过 256 KiB，已跳过预览。'; }
  } else { kind = 'binary'; }
  return { kind, text, info, name: outputName(path, kind),
    mime: mimeType(kind) };
}

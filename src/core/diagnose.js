import { readRange, matches, view } from './bytes.js';
import { signatureOf } from '../formats/signatures.js';
import { gameHeader } from '../restore/scan.js';
import { recover } from '../restore/detect.js';
import { zip } from '../formats/zip.js';
import { limits } from './policy.js';

const suffixes={
  PNG:['png'],JPEG:['jpg','jpeg','jpe'],GIF:['gif'],WebP:['webp'],BMP:['bmp'],TIFF:['tiff','tif'],ICO:['ico'],
  MP4:['mp4','m4v','m4a','mov'],WAV:['wav'],Ogg:['ogg','oga','ogv','opus'],FLAC:['flac'],
  MP3:['mp3'],PDF:['pdf'],GZIP:['gz','tgz'],DDS:['dds'],'Godot PCK':['pck'],
  'SQLite 3':['sqlite','db','sqlite3'],JSON:['json'],'glTF 二进制':['glb']
};
const magic=[
  ['PDF','%PDF-'],['FLAC','fLaC'],['Ogg','OggS'],['DDS','DDS '],['MP3','ID3'],
  ['SQLite 3','SQLite format 3\0'],['glTF 二进制','glTF'],['BMP','BM']
];
function fileKind(b){
  const h=new TextDecoder('latin1').decode(b);
  if(h.startsWith('RIFF')&&h.slice(8,12)==='WAVE')return 'WAV';
  if(h.slice(4,8)==='ftyp'){
    const brand=h.slice(8,12);
    if(/^(avif|avis|heic|heix|mif1|hevc)$/.test(brand))return 'HEIF / AVIF';
    if(brand==='qt  ')return 'QuickTime';
    return 'MP4';
  }
  if(matches(b,[73,73,42,0])||matches(b,[77,77,0,42]))return 'TIFF';
  if(matches(b,[0,0,1,0])&&b.length>=22&&view(b).getUint16(4,true)>0)return 'ICO';
  if(matches(b,[31,139,8]))return 'GZIP';
  if(h.startsWith('MZ'))return 'Windows 程序头';
  return signatureOf(b)||magic.find(([,key])=>h.startsWith(key))?.[0]||'';
}
function complete(kind,head,n){
  const dv=view(head);
  if(['WAV','WebP'].includes(kind))return head.length>=12&&dv.getUint32(4,true)+8<=n;
  if(kind==='glTF 二进制')return n>=12&&dv.getUint32(8,true)===n;
  if(kind==='PNG')return n>=45;
  if(kind==='JPEG')return n>=4;
  if(kind==='GIF')return n>=14;
  return true;
}
// A ZIP signature can describe a document or an installable package. Do not suggest
// renaming a known compound format to .zip based on its container alone.
async function compound(archive,ext){
  if(archive.ext!=='zip'||archive.start)return null;
  const known=/^(docx|docm|pptx|pptm|xlsx|xlsm|jar|apk|epub|odt|ods|odp|xpi|ipa|cbz|whl|mcpack|mcworld|love|pk3|pk4|unitypackage|vsix)$/;
  if(known.test(ext))return 'ZIP 容器 · 保留 .'+ext;
  if(archive.count>limits.entries)return null;
  try{
    const file=archive.blob,end=await zip.probe({file,head:[]});
    if(!end||end.length>limits.directory||end.offset===0xffffffff)return null;
    const {records}=await zip.open({file,limits},end);
    const paths=new Set(records.map(r=>r.path));
    if(paths.has('AndroidManifest.xml'))return 'Android 应用 · ZIP 容器';
    if(paths.has('[Content_Types].xml'))return 'Office 文档 · ZIP 容器';
    if(paths.has('META-INF/MANIFEST.MF'))return 'Java 归档 · ZIP 容器';
    if(paths.has('META-INF/container.xml'))return '电子书 · ZIP 容器';
  }catch{}
  return null;
}
export async function diagnose(file,signal){
  signal?.throwIfAborted();
  const ext=/^.+\.([^.]+)$/.exec(file.name)?.[1].toLowerCase()||'';
  const head=await readRange(file,0,Math.min(320,file.size));
  const game=gameHeader(head,file.size);
  let kind=game?.format||fileKind(head),archive,problem='';
  const split=/\.(?:z\d\d|r\d\d|[0-9]{3,}|part\d+\.rar)$/i.test(file.name);
  const pk=matches(head,[80,75,3,4])||matches(head,[80,75,5,6]);
  if(!file.size)problem='文件为空，无法检查内容。';
  else if(!game){
    try{
      const a=await recover(file,{signal});
      if(a.found)archive=a;
    }catch(e){
      if(e.name!=='PackError')throw e;
      problem=e.message;
    }
  }
  signal?.throwIfAborted();
  if(!archive&&pk)kind='ZIP';
  if(!kind&&!archive&&!problem&&file.size<=256*1024&&/^\s*[\[{]/.test(new TextDecoder().decode(head))){
    try{JSON.parse(await file.text());kind='JSON';}catch{}
  }
  const cover=archive?.start>0,doc=archive&&await compound(archive,ext);
  signal?.throwIfAborted();
  const format=doc||(archive?(cover?(kind||'前置数据')+' + ':'')+archive.format:kind||'未能确定');
  let options=doc?null:archive&&!cover?[archive.ext]:suffixes[kind];
  if(!archive&&!complete(kind,head,file.size))problem='文件长度与文件头不符，可能已截断。';
  if(!archive&&!game&&!kind&&['zip','7z','rar'].includes(ext)&&!problem)problem='未发现完整压缩包，请检查文件来源或分卷。';
  if(split&&!archive)problem='可能是分卷文件，请在解压分析中导入整组分卷。';
  if(problem||split||kind==='Windows 程序头')options=null;
  const suggest=options&&!options.includes(ext)?options[0]:'';
  const suffixText=(ext?'.'+ext:'无后缀')+(suggest?' · 建议 .'+suggest:options?' · 匹配':doc?' · 保留原名':' · 暂无改名建议');
  const integrity=problem||(archive?.encrypted?'检测到加密，请使用已有密码校验。':
    archive?'压缩包结构已识别，尚未校验内容。':
    game?.message||(kind==='Windows 程序头'?'请勿运行来源不明的程序。':kind?'已识别文件特征，可用可信的 SHA-256 比对内容。':'无法仅凭后缀判断格式，可比对 SHA-256。'));
  const action=split&&!archive?'analyze':problem||archive?'verify':suggest?'rename':game?'analyze':'make';
  return {format,ext,suggest,suffixText,integrity,action,archive,problem,cover,split,kind};
}

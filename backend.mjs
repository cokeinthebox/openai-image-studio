import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {Studio,appRoot,MODELS,SIZES,readKey,loadConfig,configPath,atomic,validate} from './core.mjs';
import {importMarkdown,startImport,listImports,cancelImport} from './imports.mjs';
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'};
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
async function body(req){req.setEncoding('utf8');let text='';for await(const chunk of req){text+=chunk;if(Buffer.byteLength(text)>8*1024*1024)throw Error('요청이 너무 큽니다.');}return JSON.parse(text||'{}');}
export function createStudioServer({studio:initialStudio,keyReader=readKey,port=Number(process.env.IMAGE_STUDIO_PORT||43286)}={}){
 let studio=initialStudio||new Studio();const token=crypto.randomBytes(32).toString('hex');
 const server=http.createServer(async(req,res)=>{
  const actualPort=server.address()?.port||port,origin='http://127.0.0.1:'+actualPort;
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'");
  if(req.headers.host!=='127.0.0.1:'+actualPort)return json(res,403,{error:'잘못된 호스트입니다.'});
  if(req.headers.origin&&req.headers.origin!==origin)return json(res,403,{error:'외부 사이트 요청은 허용하지 않습니다.'});
  try{
   const route=new URL(req.url,origin).pathname;
   if(req.method==='GET'&&route==='/api/health')return json(res,200,{appId:'openai-image-studio',version:'1.2.1'});
   if(req.method==='GET'&&route==='/api/state'){
    let configured=false;try{keyReader();configured=true;}catch{}
    return json(res,200,{token,configured,models:MODELS,sizes:SIZES,jobs:studio.jobs(),prompts:studio.catalog(),imports:listImports(studio),blocked:studio.blocked,runtime:{galleryRoot:studio.root,configFile:configPath()}});
   }
   if(route.startsWith('/api/')&&req.headers['x-studio-token']!==token)return json(res,403,{error:'로컬 세션을 새로 열어주세요.'});
   if(req.method==='GET'&&route==='/api/models')return json(res,200,await studio.models());
   if(req.method==='POST'&&route==='/api/jobs')return json(res,202,studio.enqueue(await body(req)));
   if(req.method==='POST'&&route==='/api/import'){
    const input=await body(req),settings=validate(input);let result=importMarkdown(studio,{name:input.name,text:input.text,settings});
    if(input.autoGenerate&&!result.duplicate){try{keyReader();result=startImport(studio,result.id);}catch(error){result.startError=/^[가-힣]/.test(error.message)?error.message:'API 키 연결을 확인하고 생성 시작을 눌러주세요.';}}
    return json(res,201,result);
   }
   const imported=route.match(/^\/api\/imports\/([\w-]+)\/(start|cancel)$/);
   if(req.method==='POST'&&imported){if(imported[2]==='start'){keyReader();return json(res,202,startImport(studio,imported[1]));}return json(res,200,cancelImport(studio,imported[1]));}
   if(req.method==='POST'&&route==='/api/batch'){
    const input=await body(req);const settings=validate(input);
    if(!Number.isInteger(input.from)||!Number.isInteger(input.to)||input.from<1||input.to<input.from||input.to-input.from>=100)throw Error('한 번에 1~100개의 프롬프트 번호를 선택하세요.');
    const prompts=studio.prompts.filter(p=>p.id>=input.from&&p.id<=input.to);
    if(prompts.length!==input.to-input.from+1)throw Error('선택한 번호의 프롬프트가 모두 등록되어 있어야 합니다.');
    if(studio.blocked)throw Error('대기열 정지 원인을 확인하고 재개하세요.');keyReader();
    const existing=studio.jobs();const selected=prompts.filter(p=>!existing.some(j=>j.prompt===p.prompt&&JSON.stringify(j.settings)===JSON.stringify(settings)));
    if(existing.filter(j=>j.status==='queued').length+selected.length>100)throw Error('대기열은 최대 100개입니다.');
    const jobs=selected.map(p=>studio.enqueue({...settings,promptId:p.id}));return json(res,202,{enqueued:jobs.length,skipped:prompts.length-jobs.length,ids:jobs.map(j=>j.id)});
   }
   if(req.method==='POST'&&route==='/api/settings'){
    if(studio.busy||studio.jobs().some(j=>['running','queued'].includes(j.status)))throw Error('생성이 끝난 뒤 연결 설정을 변경하세요.');
    const input=await body(req),next={...loadConfig()};
    if(input.keyFile!==undefined){if(typeof input.keyFile!=='string'||!fs.statSync(input.keyFile).isFile())throw Error('키 파일을 확인하세요.');if(!/sk-[A-Za-z0-9_-]{20,}/.test(fs.readFileSync(input.keyFile,'utf8')))throw Error('지정한 파일에서 API 키를 찾을 수 없습니다.');next.keyFile=input.keyFile;}
    if(input.galleryRoot!==undefined){if(typeof input.galleryRoot!=='string'||!path.isAbsolute(input.galleryRoot))throw Error('저장 위치를 확인하세요.');if(JSON.parse(fs.readFileSync(path.join(input.galleryRoot,'data/gallery-data.json'),'utf8')).studioLibrary!==1)throw Error('기존 누적 갤러리 폴더를 선택하세요.');next.galleryRoot=input.galleryRoot;}
    atomic(configPath(),next);if(input.galleryRoot&&path.resolve(input.galleryRoot)!==studio.root)studio=new Studio({root:path.resolve(input.galleryRoot)});
    return json(res,200,{saved:true,galleryRoot:studio.root});
   }
   if(req.method==='POST'&&route==='/api/resume')return json(res,200,studio.resume());
   if(req.method==='POST'&&route==='/api/pause')return json(res,200,studio.pause());
   const match=route.match(/^\/api\/jobs\/([\w-]+)\/(cancel|sync)$/);
   if(req.method==='POST'&&match)return json(res,200,match[2]==='cancel'?studio.cancel(match[1]):studio.merge(studio.get(match[1])));
   if(req.method!=='GET')return json(res,404,{error:'경로를 찾지 못했습니다.'});
   let file;if(route.startsWith('/media/')){
    const relative=decodeURIComponent(route.slice(7));if(!/^(images\/originals|thumbs)\/gpt-image-2-6-(sunburst|flare)\/[\w-]+\.(png|jpg|webp)$/.test(relative))return json(res,403,{error:'허용되지 않은 파일입니다.'});file=path.join(studio.root,relative);
   }else{const files={'/':'index.html','/app.js':'app.js','/style.css':'style.css'};if(!files[route])return json(res,404,{error:'파일을 찾지 못했습니다.'});file=path.join(appRoot,'public',files[route]);}
   const stat=fs.statSync(file);res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Content-Length':stat.size,'Cache-Control':'no-store'});fs.createReadStream(file).pipe(res);
  }catch(error){const safe=typeof error.message==='string'&&/^[가-힣]/.test(error.message)?error.message:'요청을 처리하지 못했습니다. 입력 설정과 로컬 파일을 확인하세요.';json(res,400,{error:safe});}
 });return server;
}

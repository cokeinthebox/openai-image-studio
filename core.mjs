import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import os from 'node:os';
import sharp from 'sharp';
import {importedPrompts,feedImports,recoverImports,resumeImports} from './imports.mjs';

export const appRoot = path.dirname(fileURLToPath(import.meta.url));
export const MODELS = ['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare'];
export const SIZES = ['1024x1536', '1024x1024', '1536x1024', 'auto'];
export function configPath() {return process.env.IMAGE_STUDIO_CONFIG_FILE || path.join(process.env.APPDATA || os.homedir(),'Image Studio Community','config.local.json');}
export function loadConfig() {try{return JSON.parse(fs.readFileSync(configPath(),'utf8'));}catch{return {};}}
export function galleryRoot() {
  const config=loadConfig();
  return path.resolve(process.env.IMAGE_STUDIO_GALLERY_ROOT || config.galleryRoot || path.join(path.dirname(configPath()),'Library'));
}
const now = () => new Date().toISOString();
export function atomic(file, data) {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const temp = file + '.' + crypto.randomUUID() + '.tmp';
  fs.writeFileSync(temp, typeof data === 'string' ? data : JSON.stringify(data,null,2));
  for(let attempt=0;;attempt++) {
    try {fs.renameSync(temp,file);break;} catch(error) {
      if(attempt>=4 || !['EACCES','EPERM','EBUSY'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,50);
    }
  }
}
export function readKey() {
  if(process.env.OPENAI_API_KEY?.trim()) return process.env.OPENAI_API_KEY.trim();
  const config = loadConfig();
  const file = process.env.OPENAI_API_KEY_FILE || config.keyFile;
  if(!file) throw Error('API 키 파일이 연결되지 않았습니다.');
  let content;
  try {content = fs.readFileSync(file,'utf8');} catch {throw Error('API 키 파일을 읽을 수 없습니다. 로컬 설정의 파일 경로를 확인하세요.');}
  const key = content.match(/sk-[A-Za-z0-9_-]{20,}/)?.[0];
  if(!key) throw Error('지정한 파일에서 API 키를 찾을 수 없습니다.');
  return key;
}
export function parsePrompts(text) {
  return [...text.matchAll(/^###\s+(\d+)\.\s+([^\r\n]+)\r?\n([\s\S]*?)(?=^##|$(?![\s\S]))/gm)]
    .map(m=>({id:Number(m[1]),title:m[2].trim(),prompt:m[3].trim()}));
}
export function validate(input) {
  const settings = {model:input.model || MODELS[0],size:input.size || SIZES[0],quality:input.quality || 'medium',output_format:input.output_format || 'png',background:input.background || 'opaque',n:1};
  if(!MODELS.includes(settings.model)) throw Error('지원하지 않는 모델입니다.');
  if(!SIZES.includes(settings.size)) throw Error('지원하지 않는 이미지 크기입니다.');
  if(!['low','medium','high','auto'].includes(settings.quality)) throw Error('지원하지 않는 품질입니다.');
  if(!['png','webp','jpeg'].includes(settings.output_format)) throw Error('지원하지 않는 파일 형식입니다.');
  if(!['opaque','transparent','auto'].includes(settings.background)) throw Error('지원하지 않는 배경 설정입니다.');
  if(settings.background==='transparent' && settings.output_format==='jpeg') throw Error('투명 배경은 PNG 또는 WebP를 선택하세요.');
  return settings;
}
export class Studio {
  constructor({root=galleryRoot(), fetcher=fetch, keyReader=readKey, }={}) {
    this.root=root; this.fetcher=fetcher; this.keyReader=keyReader;
    const store=path.join(root,'data/gallery-data.json');
    if(!fs.existsSync(store)) atomic(store,{studioLibrary:1,people:[],models:[],jobs:[]});
    this.dir=path.join(root,'data/openai-image-studio'); fs.mkdirSync(this.dir,{recursive:true});
    this.busy=false; this.blocked=false;
    this.prompts=parsePrompts(fs.readFileSync(path.join(appRoot,'references/example.md'),'utf8')).concat(importedPrompts(root)).sort((a,b)=>a.id-b.id);
    if(new Set(this.prompts.map(p=>p.id)).size!==this.prompts.length) throw Error('중복된 프롬프트 번호가 있습니다.');
    for(const job of this.jobs()) if(['queued','running'].includes(job.status)) {
      job.status=job.status==='running'?'unknown':'paused';
      job.error='이전 실행이 중단되었습니다. 중복 과금을 방지하기 위해 자동 재접수하지 않습니다.';this.save(job);
    }
    recoverImports(this);
    if(this.jobs().some(job=>job.status==='paused'))this.blocked=true;
  }
  jobs() { return fs.readdirSync(this.dir).filter(f=>/^[\w-]+\.json$/.test(f)).map(f=>JSON.parse(fs.readFileSync(path.join(this.dir,f),'utf8'))).sort((a,b)=>(b.queueSequence||Date.parse(b.createdAt)*1000)-(a.queueSequence||Date.parse(a.createdAt)*1000)); }
  save(job) {job.updatedAt=now();atomic(path.join(this.dir,job.id+'.json'),job);}
  get(id) {const job=this.jobs().find(j=>j.id===id);if(!job) throw Error('작업을 찾을 수 없습니다.');return job;}
  people() {return JSON.parse(fs.readFileSync(path.join(this.root,'data/gallery-data.json'),'utf8')).people;}
  catalog() {const people=this.people();return this.prompts.map(p=>({...p,personNumber:people.find(x=>x.prompt.trim()===p.prompt)?.number || null}));}
  async models() {
    const response=await this.fetcher('https://api.openai.com/v1/models',{headers:{Authorization:'Bearer '+this.keyReader()},signal:AbortSignal.timeout(30000)});
    if(!response.ok) throw Error('API 연결 확인 실패 (HTTP '+response.status+'). 키 권한과 프로젝트를 확인하세요.');
    const data=await response.json();return {models:MODELS.map(id=>({id,available:data.data?.some(m=>m.id===id) || false})),note:'목록 표시 여부와 실제 생성 권한은 다를 수 있습니다.'};
  }
  enqueue(input) {
    if(this.blocked) throw Error('요청 제한으로 큐가 정지되었습니다. 대기 작업을 확인하고 재개하세요.');
    this.keyReader();
    const settings=validate(input);
    const source=input.promptId ? this.prompts.find(p=>p.id===Number(input.promptId)) : null;
    if(input.promptId && !source) throw Error('프롬프트 번호를 확인하세요.');
    const prompt=(input.prompt ?? source?.prompt ?? '').trim();
    if(!prompt || prompt.length>32000) throw Error('프롬프트는 1~32000자로 입력하세요.');
    const people=this.people();
    let personNumber=input.personNumber ? Number(input.personNumber) : (people.find(p=>p.prompt.trim()===prompt)?.number || null);
    if(personNumber && !people.some(p=>p.number===personNumber)) throw Error('기존 인물 번호를 찾을 수 없습니다.');
    const fingerprint=crypto.createHash('sha256').update(JSON.stringify({prompt,settings,personNumber})).digest('hex');
    const existing=this.jobs().find(j=>j.prompt===prompt&&Object.keys(settings).every(k=>j.settings?.[k]===settings[k])&&(!j.personNumber||!personNumber||j.personNumber===personNumber)&&['queued','running','completed','unknown','paused','missing_original'].includes(j.status));
    if(existing && !input.allowDuplicate) return {...existing,deduplicated:true};
    if(this.jobs().filter(j=>j.status==='queued').length>=100) throw Error('대기열은 최대 100개입니다.');
    this.queueSequence=Math.max((this.queueSequence||0)+1,Date.now()*1000);
    const job={id:crypto.randomUUID(),createdAt:now(),queueSequence:this.queueSequence,status:'queued',title:input.title || source?.title || '직접 작성',prompt,promptId:source?.id || null,sourceNumber:source?.sourceNumber||source?.id||null,sourceFile:source?.sourceFile||null,importBatchId:input.importBatchId||null,personNumber,settings,fingerprint,producer:'OpenAI API',endpoint:'https://api.openai.com/v1/images/generations'};
    this.save(job);setImmediate(()=>this.pump());return job;
  }
  cancel(id) {const j=this.get(id);if(!['queued','paused'].includes(j.status)) throw Error('접수 전 대기 작업만 취소할 수 있습니다.');j.status='cancelled';this.save(j);return j;}
  pause() {this.blocked=true;for(const j of this.jobs().filter(j=>j.status==='queued')){j.status='paused';this.save(j);}return {paused:true};}
  resume() {this.blocked=false;for(const j of this.jobs().filter(j=>j.status==='paused')) {j.status='queued';delete j.error;this.save(j);}resumeImports(this);feedImports(this);setImmediate(()=>this.pump());return {resumed:true};}
  async pump() {
    if(this.busy || this.blocked) return;this.busy=true;
    try {let job;feedImports(this);while(!this.blocked && (job=this.jobs().filter(j=>j.status==='queued').at(-1))){await this.run(job);feedImports(this);}}
    finally {this.busy=false;}
  }
  async run(job) {
    job.status='running';job.startedAt=now();this.save(job);
    let received=false;
    try {
      const response=await this.fetcher(job.endpoint,{method:'POST',headers:{Authorization:'Bearer '+this.keyReader(),'Content-Type':'application/json','X-Client-Request-Id':job.id},body:JSON.stringify({...job.settings,prompt:job.prompt}),signal:AbortSignal.timeout(600000)});
      job.requestId=response.headers.get('x-request-id');job.httpStatus=response.status;
      if(!response.ok) {
        const data=await response.json().catch(()=>({}));
        job.status=response.status>=500?'unknown':'failed';job.errorCode=String(data.error?.code || response.status);
        // Never echo arbitrary server text: it could contain credentials or request contents.
        job.error=({401:'API 키 인증에 실패했습니다.',403:'모델 사용 권한 또는 조직 인증을 확인하세요.',429:'요청 한도 또는 잔액 제한입니다. 큐를 일시 정지했습니다.'})[response.status] || 'OpenAI API 요청이 거절되었습니다 (HTTP '+response.status+').';
        if(response.status===429 || response.status===401 || response.status===403 || response.status>=500) {
          this.blocked=true;for(const j of this.jobs().filter(j=>j.status==='queued')) {j.status='paused';this.save(j);}
        }
        this.save(job);return;
      }
      const data=await response.json();const item=data.data?.[0];
      if(!item?.b64_json) throw Error('이미지 데이터가 없는 응답입니다.');
      const bytes=Buffer.from(item.b64_json,'base64');
      const ext={jpeg:'jpg',png:'png',webp:'webp'}[job.settings.output_format];
      const model=job.settings.model.replaceAll('.','-');
      const relative='images/originals/'+model+'/'+job.id+'.'+ext;
      const original=path.join(this.root,relative);fs.mkdirSync(path.dirname(original),{recursive:true});fs.writeFileSync(original,bytes,{flag:'wx'});
      received=true;job.localImagePath=relative;job.localFileRole='generation_original';job.originalUrl=item.url || null;
      job.usage=data.usage || null;job.actualSettings={quality:data.quality ?? null,size:data.size ?? null,background:data.background ?? null,output_format:data.output_format ?? null};
      job.revisedPrompt=item.revised_prompt || null;job.apiCreated=data.created;this.save(job);
      const meta=await sharp(bytes).metadata();job.width=meta.width;job.height=meta.height;job.format=meta.format;
      job.localPreviewPath='thumbs/'+model+'/'+job.id+'.jpg';
      fs.mkdirSync(path.dirname(path.join(this.root,job.localPreviewPath)),{recursive:true});
      await sharp(bytes).resize({width:384,height:512,fit:'inside',withoutEnlargement:true}).flatten({background:'#fff'}).jpeg({quality:82}).toFile(path.join(this.root,job.localPreviewPath));
      job.status='completed';job.finishedAt=now();this.save(job);
      try {this.merge(job);} catch {job.galleryError='이미지는 저장되었지만 갤러리 병합이 완료되지 않았습니다. gallery_sync로 재시도하세요.';this.save(job);}
    } catch(error) {
      job.status=received?'saved_unindexed':'unknown';
      job.error=received?'원본은 저장되었습니다. 미리보기 또는 병합을 확인하세요.':'응답 완료를 확인할 수 없습니다. 중복 과금 방지를 위해 자동 재시도하지 않습니다.';
      this.save(job);
      if(!received) {this.blocked=true;for(const j of this.jobs().filter(j=>j.status==='queued')) {j.status='paused';this.save(j);}}
    }
  }
  merge(job) {
    if(job.status!=='completed') throw Error('완료한 작업만 병합할 수 있습니다.');
    const lock=path.join(this.root,'data/openai-gallery.lock');const fd=fs.openSync(lock,'wx');
    try {
      const file=path.join(this.root,'data/gallery-data.json');
      const data=JSON.parse(fs.readFileSync(file,'utf8'));
      if(!data.jobs.some(j=>j.assetKey==='openai-api-'+job.id)) {
        let person=data.people.find(p=>p.number===job.personNumber) || data.people.find(p=>p.prompt.trim()===job.prompt);
        if(!person) {person={number:Math.max(0,...data.people.map(p=>p.number))+1,name:job.title,handle:'openai_'+job.id.slice(0,8),prompt:job.prompt,sourceBatch:job.importBatchId?'markdownImport':'openaiLocalStudio',sourceNumber:job.sourceNumber||job.promptId,sourceFile:job.sourceFile,availableModelKeys:[]};data.people.push(person);}
        job.personNumber=person.number;
        const modelKey=job.settings.model.replaceAll('.','-');
        if(!data.models.some(m=>m.key===modelKey)) data.models.push({key:modelKey,label:job.settings.model,displayName:job.settings.model+' · OpenAI API'});
        person.availableModelKeys=[...new Set([...(person.availableModelKeys || []),modelKey])];
        data.jobs.push({number:person.number,modelKey,assetKey:'openai-api-'+job.id,generationId:job.id,producer:'OpenAI API',generationMode:'text-to-image',prompt:job.prompt,settings:job.settings,actualSettings:job.actualSettings,status:'completed',saved:true,localImagePath:job.localImagePath,localPreviewPath:job.localPreviewPath,localFileRole:'generation_original',originalUrl:job.originalUrl,width:job.width,height:job.height,format:job.format,requestId:job.requestId,usage:job.usage,createdAt:job.createdAt});
        data.updatedAt=now();
        atomic(file,data);
      }
      delete job.galleryError;job.gallerySyncedAt=now();this.save(job);return job;
    } finally {fs.closeSync(fd);fs.unlinkSync(lock);}
  }
}


import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {appRoot,MODELS,SIZES} from './core.mjs';

const base='http://127.0.0.1:'+(process.env.IMAGE_STUDIO_PORT || 43286);
async function connect() {
  try {return await (await fetch(base+'/api/state')).json();} catch {}
  const child=spawn(process.execPath,[path.join(appRoot,'server.mjs')],{cwd:appRoot,detached:true,windowsHide:true,stdio:'ignore'});child.unref();
  for(let i=0;i<40;i++) {await new Promise(r=>setTimeout(r,250));try {return await (await fetch(base+'/api/state')).json();} catch {}}
  throw Error('로컬 생성기에 연결하지 못했습니다. npm start를 실행하세요.');
}
async function api(route,method='GET',data) {
  const state=await connect();const response=await fetch(base+route,{method,headers:{'Content-Type':'application/json','X-Studio-Token':state.token},body:data?JSON.stringify(data):undefined});
  const result=await response.json();if(!response.ok) throw Error(result.error || '요청 실패');return result;
}
const server=new McpServer({name:'openai-image-studio',version:'1.2.1'});
const output=data=>({content:[{type:'text',text:JSON.stringify(data,null,2)}]});
function tool(name,description,schema,fn,readOnly=false) {
  server.registerTool(name,{description,inputSchema:schema,annotations:{readOnlyHint:readOnly,destructiveHint:false,idempotentHint:readOnly,openWorldHint:!readOnly}},async args=>{try {return output(await fn(args));} catch {return {isError:true,content:[{type:'text',text:'작업에 실패했습니다. 생성기 화면에서 설정과 상태를 확인하세요.'}]};}});
}
tool('studio_status','로컬 생성기의 키 연결, 작업 상태, 화면 주소 확인. 키 값은 반환하지 않음.',{},async()=>{const s=await connect();return {url:base,configured:s.configured,blocked:s.blocked,jobs:s.jobs};},true);
tool('list_prompts','등록된 인물 사진 프롬프트 검색 및 기존 인물 번호 확인.',{query:z.string().optional()},async({query})=>{const s=await connect();return s.prompts.filter(p=>!query || (p.title+' '+p.prompt+' '+p.id).toLowerCase().includes(query.toLowerCase()));},true);
tool('check_models','OpenAI API 키 연결과 GPT Image 2.6 모델 목록 확인. 이미지 생성 과금 없음.',{},()=>api('/api/models'),true);
tool('generate_image','OpenAI API로 이미지 1장을 유료 생성. promptId 또는 prompt 필수. 같은 설정은 중복 방지. 접수 후 studio_status로 상태 확인. unknown은 자동 재시도 금지.',{promptId:z.number().int().positive().optional(),prompt:z.string().min(1).max(32000).optional(),title:z.string().optional(),personNumber:z.number().int().positive().optional(),model:z.enum(MODELS).optional(),size:z.enum(SIZES).optional(),quality:z.enum(['low','medium','high','auto']).optional(),output_format:z.enum(['png','jpeg','webp']).optional(),background:z.enum(['opaque','transparent','auto']).optional(),allowDuplicate:z.boolean().optional()},args=>api('/api/jobs','POST',args));
tool('cancel_queued_job','아직 API에 접수하지 않은 대기 작업 취소.',{id:z.string().uuid()},({id})=>api('/api/jobs/'+id+'/cancel','POST',{}));
tool('resume_queue','한도/중단 원인을 해결한 뒤 paused 작업 재개. unknown 작업은 재접수하지 않음.',{},()=>api('/api/resume','POST',{}));
tool('gallery_sync','완료 이미지의 누적 갤러리 병합 재시도. API 재생성이나 과금 없음.',{id:z.string().uuid()},({id})=>api('/api/jobs/'+id+'/sync','POST',{}));
tool('import_markdown','MD 원문을 인식하고 파일별 작업을 등록. autoGenerate=true면 유료 API 생성을 자동 시작. 기존 동일 프롬프트와 설정은 재접수하지 않음.',{name:z.string(),text:z.string().max(4*1024*1024),autoGenerate:z.boolean().default(false),model:z.enum(MODELS).optional(),size:z.enum(SIZES).optional(),quality:z.enum(['low','medium','high','auto']).optional(),output_format:z.enum(['png','jpeg','webp']).optional()},args=>api('/api/import','POST',args));
tool('list_imports','가져온 MD 파일별 인식 수, 생성 진행, 결과와 원문 조회.',{},async()=>{const s=await connect();return s.imports||[];},true);
tool('start_import','등록된 MD 파일의 미접수 프롬프트를 유료 생성 시작.',{id:z.string().uuid()},({id})=>api('/api/imports/'+id+'/start','POST',{}));
tool('cancel_import','MD 파일의 접수 전 대기 작업 취소. 이미 접수된 요청은 완료됨.',{id:z.string().uuid()},({id})=>api('/api/imports/'+id+'/cancel','POST',{}));
tool('pause_queue','현재 한 장이 완료된 뒤 생성 대기열 일시 정지.',{},()=>api('/api/pause','POST',{}));
await server.connect(new StdioServerTransport());

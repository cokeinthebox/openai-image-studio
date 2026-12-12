import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {Studio,validate,parsePrompts,appRoot} from '../core.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

function fixture(fetcher) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'image-studio-test-'));fs.mkdirSync(path.join(root,'data'));
  const prompts=parsePrompts(fs.readFileSync(path.join(appRoot,'references/example.md'),'utf8'));
  const data={people:[{number:223,name:'기존 인물',prompt:prompts[0].prompt,availableModelKeys:['existing']}],models:[{key:'existing'}],jobs:[{assetKey:'preserve-existing',saved:false}],embeddedImages:{}};
  fs.writeFileSync(path.join(root,'index.html'),'const DATA='+JSON.stringify(data)+";\n'use strict';");
  fs.writeFileSync(path.join(root,'data/gallery-data.json'),JSON.stringify(data));
  return {root,studio:new Studio({root,fetcher,keyReader:()=> 'test-secret-never-real',organize:false})};
}
async function settled(studio) {for(let i=0;i<100;i++){await new Promise(r=>setTimeout(r,20));if(!studio.busy && !studio.jobs().some(j=>j.status==='queued'))return;}throw Error('queue timeout');}
test('예제 2개 프롬프트 및 설정 검증',()=>{
  assert.equal(parsePrompts(fs.readFileSync(path.join(appRoot,'references/example.md'),'utf8')).length,2);
  assert.throws(()=>validate({model:'fake'}));assert.throws(()=>validate({output_format:'jpeg',background:'transparent'}));
});
test('원본·미리보기 저장, 기존 인물 연결, 기존 데이터 보존, 중복 과금 방지',async()=>{
  let calls=0;const bytes=await sharp({create:{width:32,height:48,channels:3,background:'#345678'}}).png().toBuffer();
  const {root,studio}=fixture(async(url,options)=>{calls++;assert.equal(url,'https://api.openai.com/v1/images/generations');assert.equal(JSON.parse(options.body).n,1);return new Response(JSON.stringify({data:[{b64_json:bytes.toString('base64')}],size:'32x48',quality:'medium',usage:{total_tokens:7}}),{headers:{'x-request-id':'req_test'}});});
  try {
    const j=studio.enqueue({promptId:1});await settled(studio);const job=studio.get(j.id);assert.equal(job.status,'completed');assert.equal(job.personNumber,223);assert.equal(job.width,32);assert.ok(fs.existsSync(path.join(root,job.localImagePath)));assert.ok(fs.existsSync(path.join(root,job.localPreviewPath)));
    const data=JSON.parse(fs.readFileSync(path.join(root,'data/gallery-data.json')));assert.equal(data.people.length,1);assert.equal(data.jobs[0].assetKey,'preserve-existing');assert.equal(data.jobs.length,2);assert.ok(data.people[0].availableModelKeys.includes('existing'));
    assert.equal(studio.enqueue({promptId:1}).deduplicated,true);assert.equal(calls,1);studio.merge(job);assert.equal(JSON.parse(fs.readFileSync(path.join(root,'data/gallery-data.json'))).jobs.length,2);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});
test('429이면 대기 중단, 오류 본문의 키 노출 방지',async()=>{
  const {root,studio}=fixture(async()=>new Response(JSON.stringify({error:{message:'test-secret-never-real',code:'rate_limit_exceeded'}}),{status:429}));
  try {const j=studio.enqueue({promptId:1});const other=studio.enqueue({promptId:2});await settled(studio);assert.equal(studio.get(j.id).status,'failed');assert.equal(studio.get(other.id).status,'paused');assert.equal(studio.blocked,true);assert.ok(!JSON.stringify(studio.jobs()).includes('test-secret-never-real'));}finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('통신 단절은 unknown으로 기록하고 자동 재시도하지 않음',async()=>{
  let calls=0;const {root,studio}=fixture(async()=>{calls++;throw Error('offline');});
  try {const j=studio.enqueue({promptId:1});await settled(studio);assert.equal(studio.get(j.id).status,'unknown');studio.resume();await settled(studio);assert.equal(calls,1);assert.equal(studio.enqueue({promptId:1}).deduplicated,true);}finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('MCP stdio 연결과 도구 검색',async()=>{
  const transport=new StdioClientTransport({command:process.execPath,args:[path.join(appRoot,'mcp.mjs')],stderr:'pipe'});const client=new Client({name:'studio-test',version:'1.0'});
  try {await client.connect(transport);const list=await client.listTools();assert.equal(list.tools.length,12);assert.ok(list.tools.some(t=>t.name==='generate_image'));assert.ok(list.tools.some(t=>t.name==='import_markdown'));}finally{await client.close();}
});

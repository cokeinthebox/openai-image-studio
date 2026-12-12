const {app,BrowserWindow,Menu,dialog,ipcMain,shell,utilityProcess}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
app.setPath('userData',process.env.IMAGE_STUDIO_DESKTOP_USER_DATA||path.join(app.getPath('appData'),'Image Studio Community'));
const port=Number(process.env.IMAGE_STUDIO_PORT||43286),origin='http://127.0.0.1:'+port;
let window,worker,closing=false,waitingToQuit=false,configFile;
const locked=app.requestSingleInstanceLock();if(!locked)app.quit();
app.on('second-instance',()=>{if(window){if(window.isMinimized())window.restore();window.show();window.focus();}});
async function state(){const r=await fetch(origin+'/api/state',{signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('생성기 연결을 확인하세요.');return r.json();}
async function api(route,data){const s=await state();const r=await fetch(origin+route,{method:'POST',headers:{'Content-Type':'application/json','X-Studio-Token':s.token},body:JSON.stringify(data)});const v=await r.json();if(!r.ok)throw Error(v.error||'설정을 저장하지 못했습니다.');return v;}
async function health(){try{const r=await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)});const value=await r.json();return r.ok&&value.appId==='openai-image-studio'&&value.version==='1.3.0';}catch{return false;}}
function readConfig(file){try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return {};}}
function saveConfig(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(value,null,2));fs.renameSync(tmp,file);}
async function ensureConfig(){
 configFile=path.join(app.getPath('userData'),'config.local.json');
 let config=readConfig(configFile);
 if(!fs.existsSync(configFile)){config={...readConfig(path.join(root,'desktop.defaults.json')),...(!app.isPackaged?readConfig(path.join(root,'config.local.json')):{})};}
 config.galleryRoot ||= path.join(app.getPath('userData'),'Library');
 saveConfig(configFile,config);
}
async function startBackend(){
 if(await health())return;
 // Any occupied port must be resolved before constructing a second Studio, which recovers queued records.
 let existing;try{existing=await fetch(origin+'/api/state',{signal:AbortSignal.timeout(1500)});}catch(error){if(error.name==='TimeoutError')throw Error('기존 생성 서버의 응답을 기다린 뒤 앱을 다시 실행하세요.');}
 if(existing){let value;try{value=await existing.json();}catch{}throw Error('이전 버전 생성 서버가 실행 중이거나 포트가 사용 중입니다. 기존 서버를 종료한 뒤 앱을 다시 실행하세요.');}
 const log=path.join(app.getPath('userData'),'backend.log');
 worker=utilityProcess.fork(path.join(root,'server.mjs'),[],{cwd:root,env:{...process.env,IMAGE_STUDIO_CONFIG_FILE:configFile,IMAGE_STUDIO_PORT:String(port)},stdio:'pipe',serviceName:'Image Studio API'});
 const write=bytes=>{fs.appendFileSync(log,bytes);};worker.stdout?.on('data',write);worker.stderr?.on('data',write);
 worker.on('exit',code=>{worker=null;if(!closing&&code&&!process.argv.includes('--smoke-test')){dialog.showErrorBox('생성기 연결 종료','앱을 다시 실행해 작업 상태를 확인하세요. 미확인 요청은 자동 재생성하지 않습니다.');}});
 for(let i=0;i<100;i++){if(await health())return;await new Promise(r=>setTimeout(r,150));}
 throw Error('생성 서버를 시작하지 못했습니다. 포트 43286 사용 여부와 저장 위치를 확인하세요.');
}
function validSender(event){if(!event.senderFrame||new URL(event.senderFrame.url).origin!==origin)throw Error('허용되지 않은 요청입니다.');}
async function selectKey(){
 const selected=await dialog.showOpenDialog(window,{title:'기존 OpenAI API 키 파일 선택',properties:['openFile'],filters:[{name:'키 파일',extensions:['txt','env','local']},{name:'모든 파일',extensions:['*']}]});
 if(selected.canceled)return {cancelled:true};
 const result=await api('/api/settings',{keyFile:selected.filePaths[0]});saveConfig(configFile,{...readConfig(configFile),keyFile:selected.filePaths[0]});return result;
}
async function selectGallery(){
 const selected=await dialog.showOpenDialog(window,{title:'Image Studio Community 라이브러리 선택',properties:['openDirectory']});if(selected.canceled)return {cancelled:true};
 const result=await api('/api/settings',{galleryRoot:selected.filePaths[0]});saveConfig(configFile,{...readConfig(configFile),galleryRoot:selected.filePaths[0]});return result;
}
async function openStorage(){const s=await state();const config=readConfig(configFile);const folder=s.runtime?.galleryRoot||config.galleryRoot;if(!folder||!path.isAbsolute(folder))throw Error('저장 위치를 확인하세요.');const error=await shell.openPath(folder);if(error)throw Error('저장 폴더를 열지 못했습니다.');return {opened:true};}
async function chooseMarkdown(){const selected=await dialog.showOpenDialog(window,{title:'생성할 프롬프트 MD 파일 선택',properties:['openFile','multiSelections'],filters:[{name:'Markdown 프롬프트',extensions:['md','markdown']}]});if(selected.canceled)return {cancelled:true};const files=selected.filePaths.map(file=>{if(!/\.(md|markdown)$/i.test(file)||fs.statSync(file).size>4*1024*1024)throw Error('4MB 이하의 MD 파일을 선택하세요.');return {name:path.basename(file),text:fs.readFileSync(file,'utf8')};});return {files};}
function setupIPC(){for(const [name,handler]of Object.entries({selectKey,selectGallery,openStorage,chooseMarkdown})){ipcMain.handle('studio:'+name,async event=>{validSender(event);try{return await handler();}catch(error){return {error:error.message};}});}}
async function popup(url){
 try{const target=new URL(url);if(target.origin!==origin)return;const relative=decodeURIComponent(target.pathname.replace(/^\/media\//,''));if(!/^images\/originals\/gpt-image-2-6-(sunburst|flare)\/[\w-]+\.(png|jpg|webp)$/.test(relative))return;const s=await state();const base=s.runtime?.galleryRoot||readConfig(configFile).galleryRoot;const file=path.resolve(base,relative);if(file.startsWith(path.resolve(base)+path.sep))await shell.openPath(file);}catch{}
}
async function finish(){closing=true;worker?.kill();worker=null;app.quit();}
async function onClose(event){
 if(closing)return;event.preventDefault();
 if(!worker)return finish();
 let active=true;try{active=(await state()).jobs.some(j=>['running','queued'].includes(j.status));}catch{}
 if(!active)return finish();if(waitingToQuit)return;
 const answer=await dialog.showMessageBox(window,{type:'question',title:'이미지 생성 중',message:'생성이 진행 중입니다.',detail:'완료 후 종료를 선택하면 창을 유지하고 대기열이 끝난 뒤 종료합니다. 즉시 종료하면 현재 요청의 완료 여부를 확인하지 못할 수 있습니다.',buttons:['계속 사용','완료 후 종료','즉시 종료'],defaultId:0,cancelId:0});
 if(answer.response===2)return finish();
 if(answer.response===1){waitingToQuit=true;window.setTitle('빛의 기록 · 생성 완료 후 종료');const timer=setInterval(async()=>{try{if(!(await state()).jobs.some(j=>['running','queued'].includes(j.status))){clearInterval(timer);finish();}}catch{}},2500);}
}
async function boot(){
 await ensureConfig();await startBackend();setupIPC();
 window=new BrowserWindow({width:1380,height:940,minWidth:850,minHeight:650,show:false,title:'빛의 기록 · Image Studio',backgroundColor:'#10121b',icon:path.join(root,'desktop/icon.png'),webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 window.webContents.setWindowOpenHandler(({url})=>{popup(url);return {action:'deny'};});
 window.webContents.on('will-navigate',(event,url)=>{if(new URL(url).origin!==origin)event.preventDefault();});
 window.webContents.session.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
 window.on('close',onClose);window.once('ready-to-show',()=>{if(!process.argv.includes('--smoke-test'))window.show();});
 Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'파일',submenu:[{label:'프롬프트 MD 가져오기',accelerator:'CmdOrCtrl+O',click:async()=>{try{const result=await chooseMarkdown();if(result.files)window.webContents.send('studio:markdown-files',result.files);}catch(e){dialog.showErrorBox('MD 가져오기',e.message);}}},{type:'separator'},{label:'저장 폴더 열기',click:()=>openStorage().catch(e=>dialog.showErrorBox('저장 위치',e.message))},{label:'API 키 파일 선택',click:()=>selectKey().catch(e=>dialog.showErrorBox('API 키 연결',e.message))},{label:'라이브러리 선택',click:()=>selectGallery().catch(e=>dialog.showErrorBox('저장 위치',e.message))},{type:'separator'},{role:'quit',label:'종료'}]},{label:'보기',submenu:[{role:'reload',label:'새로고침'},{role:'resetZoom',label:'기본 크기'},{role:'zoomIn',label:'확대'},{role:'zoomOut',label:'축소'},{role:'togglefullscreen',label:'전체 화면'}]},{label:'도움말',submenu:[{label:'앱 정보',click:()=>dialog.showMessageBox(window,{title:'빛의 기록',message:'Image Studio Community '+app.getVersion(),detail:'OpenAI API 직접 연결 · 키 값은 화면에 표시하지 않습니다. 생성 요청에는 API 이용료가 발생합니다.'})}]}]));
 await window.loadURL(origin);
 if(!process.argv.includes('--smoke-test'))window.show();
 if(process.argv.includes('--smoke-test')){
  for(let i=0;i<60;i++){if(await window.webContents.executeJavaScript('document.querySelectorAll(".preset").length>0'))break;await new Promise(r=>setTimeout(r,250));}
  const result=await window.webContents.executeJavaScript('({title:document.title,desktop:!!window.imageStudioDesktop,prompts:document.querySelectorAll(".preset").length,nodeExposed:typeof window.require!=="undefined",keyTextVisible:document.body.innerText.includes("sk-proj-")})');
  result.ownedBackend=!!worker;result.packaged=app.isPackaged;
  if(process.env.IMAGE_STUDIO_SMOKE_REPORT)fs.writeFileSync(process.env.IMAGE_STUDIO_SMOKE_REPORT,JSON.stringify(result,null,2));
  await finish();
 }
}
if(locked)app.whenReady().then(boot).catch(error=>{if(process.argv.includes('--smoke-test')){if(process.env.IMAGE_STUDIO_SMOKE_REPORT)fs.writeFileSync(process.env.IMAGE_STUDIO_SMOKE_REPORT,JSON.stringify({error:error.message}));}else dialog.showErrorBox('빛의 기록 실행 오류',error.message);finish();});
app.on('before-quit',event=>{if(!closing&&window){event.preventDefault();window.close();}});
app.on('window-all-closed',()=>{if(!closing)finish();});

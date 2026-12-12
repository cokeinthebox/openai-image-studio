const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
if(process.platform !== 'win32' || process.arch !== 'x64') throw Error('Windows x64 required');
const output = path.resolve('release', 'Image-Studio-' + Date.now());
const app = path.join(output, 'resources', 'app');
function copyTree(source, destination) {
  fs.mkdirSync(destination,{recursive:true});
  for(const item of fs.readdirSync(source,{withFileTypes:true})) {
    const from=path.join(source,item.name), to=path.join(destination,item.name);
    if(item.isDirectory()) copyTree(from,to);
    else fs.copyFileSync(from,to);
  }
}
copyTree(path.dirname(require('electron')),output);
fs.renameSync(path.join(output, 'electron.exe'), path.join(output, 'Image Studio Community.exe'));
fs.mkdirSync(app, {recursive:true});
const files = [
  'package.json','package-lock.json','backend.mjs','imports.mjs','core.mjs','server.mjs','mcp.mjs',
  'public/index.html','public/style.css','public/app.js','references/example.md',
  'desktop/main.cjs','desktop/preload.cjs','desktop/mcp.cjs','desktop/icon.png','desktop.defaults.json'
];
for(const file of files) {
  fs.mkdirSync(path.dirname(path.join(app,file)),{recursive:true});
  fs.copyFileSync(file,path.join(app,file));
}
execFileSync(process.execPath,[process.env.npm_execpath,'ci','--omit=dev','--ignore-scripts','--no-fund','--no-audit'],{cwd:app,stdio:'inherit'});
fs.copyFileSync('README.md',path.join(output,'README.md'));
console.log(output);


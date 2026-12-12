const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const profile=process.env.IMAGE_STUDIO_DESKTOP_USER_DATA||path.join(process.env.APPDATA||path.join(os.homedir(),'AppData/Roaming'),'Image Studio Community');
const config=path.join(profile,'config.local.json');fs.mkdirSync(profile,{recursive:true});
if(!fs.existsSync(config))fs.copyFileSync(path.join(__dirname,'../desktop.defaults.json'),config,fs.constants.COPYFILE_EXCL);
process.env.IMAGE_STUDIO_CONFIG_FILE=config;
import('../mcp.mjs');

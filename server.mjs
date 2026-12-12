import {createStudioServer} from './backend.mjs';
const port=Number(process.env.IMAGE_STUDIO_PORT||43286);
const server=createStudioServer({port});
server.listen(port,'127.0.0.1',()=>console.error('Image Studio Community: http://127.0.0.1:'+port));
server.on('error',error=>{console.error(error.code==='EADDRINUSE'?'생성기가 이미 실행 중이거나 포트가 사용 중입니다.':'로컬 서버를 시작하지 못했습니다.');process.exit(1);});

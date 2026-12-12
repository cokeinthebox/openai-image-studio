# 빛의 기록 · Image Studio Community

Windows x64용 독립 Electron 앱입니다. OpenAI Images API로 직접 생성, MD 일괄 작업, 결과 검색, MCP 도구 12개를 지원합니다. OpenAI 공식 앱이 아닙니다.

## 사용법

1. [Releases](https://github.com/cokeinthebox/openai-image-studio/releases/latest)에서 Windows x64 ZIP 전체를 풀고 **Image Studio Community.exe**를 실행합니다. Node.js 설치가 필요 없습니다. 코드는 서명되지 않았습니다.
2. **API 키 파일 선택**에서 본인의 키만 적힌 로컬 텍스트 파일을 선택합니다. OPENAI_API_KEY 또는 OPENAI_API_KEY_FILE 환경 변수가 파일 설정보다 우선합니다.
3. **API 연결 확인**으로 모델 목록을 조회하세요. gpt-image-2.6-sunburst 또는 gpt-image-2.6-flare에 접근 가능한 계정과 API 결제가 필요합니다.
4. **직접 입력**에서 한 장을 만들거나 **MD 일괄**에 파일을 놓습니다. 왼쪽 아래 설정에서 키와 저장 위치를 관리합니다. 최근 작업을 선택하면 크게 표시되고 미리보기를 누르면 원본이 열립니다. **자동 생성이 기본으로 켜져 있어 새 프롬프트마다 유료 요청을 보냅니다.** 먼저 확인하려면 파일 추가 전에 자동 생성을 끄세요.

[MD 예제](references/example.md)를 참고하세요. 파일당 4MB와 1,000개까지 지원합니다. 기존 접수와 동일한 설정 및 내용은 건너뜁니다. 일시 정지와 취소는 대기 작업에 적용됩니다.

## 저장과 연결

기본 폴더는 %APPDATA%\Image Studio Community\Library 입니다. 원본은 images/originals, 미리보기는 thumbs, 작업 이력은 data, 문서는 references에 보관합니다. 설정에는 키 파일 경로가 기록됩니다. 개인 키와 저장 폴더는 공유하지 마세요. 127.0.0.1의 43286 포트에서 동작하며 같은 PC의 다른 프로세스가 접근할 수 있습니다.

## 개발과 MCP

Windows x64와 Node.js 24에서 아래 명령을 순서대로 실행합니다.

    npm ci
    npm test
    npm run desktop

npm run build:desktop 명령은 release 아래에 실행 폴더를 만듭니다. npm start는 웹 서버를 실행합니다. MCP 클라이언트에는 node 명령과 mcp.mjs의 절대 경로를 인수로 등록하세요. import_markdown은 기본적으로 등록만 하며 start_import 또는 autoGenerate 옵션으로 생성을 시작합니다. generate_image는 유료 요청입니다.

테스트는 모의 API를 사용합니다. Electron, Chromium 및 npm 의존성에는 각각의 라이선스가 적용됩니다. 배포 시 관련 고지 파일을 함께 유지하세요.

# Zotero와 ChatGPT 구독 웹을 잇는 방식

- 날짜: 2026-12-11
- 상태: 적용 중
- 범위: paper-read-assist 전체

## 결정
Zotero 리더에서 읽으면서 ChatGPT 구독(chatgpt.com 웹)을 그대로 쓴다. Zotero 플러그인이 작업을 대기열에 넣고, Chrome 확장이 Zotero 내장 서버(127.0.0.1:23119)를 롱폴링해 가져가 chatgpt.com 페이지에 입력·첨부·전송한다. 논문 대화는 ChatGPT 프로젝트(기본 `papers`, 사용자가 지정 가능) 안에 만든다.

추가 (같은 날): Zotero 메인 창 오른쪽에 ChatGPT 패널(내장 remote browser + window actor)을 두고, 패널이 열려 있으면 작업을 패널로 보낸다. 사용자가 로그인·봇 확인은 직접 처리하고 패널 폭은 조절하기로 해서 Chrome 탭을 오가지 않는 쪽을 택했다. Chrome 경로는 패널이 닫혀 있을 때의 대안으로 유지하고, 화면 조작 코드(`chatgpt-dom.js`, `chatgpt-driver.js`)는 두 경로가 공유한다.

추가 (2026-12-14): 논문 ↔ ChatGPT 대화 연결은 Zotero 데이터 폴더의 `askgpt/chats.json`에 둔다. 링크 첨부는 눈에 보이지만 Zotero 동기화로 그룹 라이브러리 사용자에게까지 퍼지고, 설정값(`prefs.js`)은 논문 수에 따라 계속 커져서 제외했다. 보이지 않는 단점은 툴팁의 연결 표시와 우클릭 "연결 해제" 메뉴로 보완한다.

## 이유와 영향
- API 키 방식은 추가 비용이 들고 지금의 ChatGPT 대화 흐름을 쓰지 못해 제외했다.
- `?q=` URL 방식은 매번 새 대화라 맥락이 끊기고 첨부가 안 된다. macOS 키보드 자동화는 창 포커스를 빼앗고 업로드 완료·답변 생성 중 여부를 알 수 없다.
- Native messaging이나 별도 로컬 서버는 설치할 것이 늘어난다. Zotero 서버를 재사용하면 플러그인과 확장 두 개만 설치하면 된다.
- 대가: chatgpt.com 화면 구조가 바뀌면 선택자를 고쳐야 한다 ([chatgpt-dom.md](../chatgpt-dom.md)). chatgpt.com 탭이 보이는 상태로 열려 있어야 한다.
- 브라우저는 Chrome 기준이지만, 같은 확장이 Chromium 계열(Edge, Brave, Arc 등)에서도 동작한다.

## 관련 문서
- [README](../../README.md)

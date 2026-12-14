# paper-read-assist

Zotero에서 논문을 읽으면서 ChatGPT(구독 웹, chatgpt.com)에 선택한 문장과 논문을 바로 보내는 도구입니다. API 키는 쓰지 않습니다. ChatGPT는 **Zotero 오른쪽 패널** 또는 **Chrome 탭** 중 한 곳에 띄웁니다.

## 구성

| 폴더 | 역할 |
|---|---|
| `zotero-plugin/` | Zotero 10 플러그인. 선택 팝업에 "Ask GPT", 리더 툴바에 요약·패널 아이콘 버튼, 오른쪽 ChatGPT 패널 |
| `chrome-extension/` 의 `chatgpt-dom.js`, `chatgpt-driver.js` | ChatGPT 화면 조작 코드. Chrome 확장과 Zotero 패널이 함께 씀 (빌드 때 플러그인에 복사) |
| `Makefile`, `scripts/release.sh` | 플러그인 빌드 (`make xpi`), 릴리스 (`make release VERSION=x.y.z`) |
| `updates.json` | Zotero "업데이트 확인"이 읽는 파일. 릴리스 때 자동 갱신 |
| `chrome-extension/` | Chrome 확장. Zotero에서 작업을 받아 chatgpt.com 탭에 입력·첨부·전송 |
| `docs/chatgpt-dom.md` | ChatGPT 화면 의존 사항과 깨졌을 때 고치는 방법 |
| `docs/decisions/` | 설계 결정 기록 |

```
패널이 열려 있으면:  Zotero 리더 ──▶ Zotero 오른쪽 ChatGPT 패널 (내장 브라우저)
패널이 닫혀 있으면:  Zotero 리더 ──(대기열)──▶ Zotero 내장 서버 127.0.0.1:23119/askgpt ◀──롱폴링── Chrome 확장 ──▶ chatgpt.com 탭
```

## 설치

1. **Zotero 플러그인 받기**: [Releases](https://github.com/jyKim-97/paper-read-assist/releases/latest)에서 `ask-gpt.xpi`를 받습니다. 직접 빌드하려면 `make xpi` (→ `dist/ask-gpt.xpi`).
2. **Zotero에 설치**: Zotero → 도구(Tools) → 플러그인(Plugins) → 톱니바퀴 → "Install Plugin From File…" → `ask-gpt.xpi`.
3. **Chrome 확장 설치** (Chrome을 쓸 때만): `chrome://extensions` → 오른쪽 위 "개발자 모드" 켜기 → "압축해제된 확장 프로그램을 로드합니다" → `chrome-extension/` 폴더 선택.
4. chatgpt.com 탭을 열고 로그인합니다. 이미 열려 있었다면 새로고침합니다.

### 업데이트

- **Zotero 플러그인**: 도구 → 플러그인 → 톱니바퀴 → "Check for Updates". Zotero는 하루에 한 번 스스로도 확인합니다. 지우고 다시 설치할 필요가 없습니다. 패널이 이상하면 Zotero를 재시작합니다 (패널의 페이지 쪽 모듈이 캐시되기 때문).
- **Chrome 확장**: `git pull` 후 `chrome://extensions`에서 새로고침(↻), chatgpt.com 탭도 새로고침.
- **새 버전 내보내기** (개발자): 변경을 커밋한 뒤 `make release VERSION=x.y.z`. 두 manifest의 버전을 올리고, xpi를 GitHub Release로 올린 다음 `updates.json`을 갱신해 push합니다. `gh` 로그인이 필요합니다.

## 사용법

- **Zotero 패널**: 리더 툴바의 패널 아이콘(오른쪽 사이드바 모양)으로 오른쪽 패널을 열고 닫습니다. 처음 한 번 패널 안에서 ChatGPT에 로그인합니다 (Chrome과 로그인이 따로입니다). 경계선을 끌어 폭을 조절하고, 폭과 열림 상태는 기억됩니다. 패널이 열려 있으면 모든 작업이 패널로 갑니다.
- **Chrome**: 패널이 닫혀 있으면 작업이 Chrome으로 갑니다. Zotero 창과 Chrome 창을 나란히 두고, chatgpt.com 탭이 **화면에 보이는 상태**여야 작업을 가져갑니다.

- **GPT 요약** (리더 툴바의 문서 아이콘): 이 논문에 연결된 ChatGPT 대화가 있으면 그 대화를 엽니다. 없거나 **Shift+클릭**이면 `papers` 프로젝트에 새 대화를 열고 논문 파일을 첨부해 요약을 요청합니다. **우클릭**하면 "연결된 대화 열기 / 새로 요약 / 대화 연결 해제" 메뉴가 나오고, 마우스를 올리면 연결 여부가 보입니다.
- **Ask GPT** (텍스트 드래그 → 팝업 버튼): 선택한 문장을 인용 형태로 ChatGPT **현재 대화의 입력창에 넣기만 하고 보내지 않습니다.** ChatGPT(패널 또는 Chrome 창)로 포커스가 옮겨지고 커서가 인용 아래에 있으니, 질문을 입력하고 직접 Enter를 누르면 됩니다. 여러 번 누르면 인용이 이어 붙습니다. 이 논문에 연결된 대화가 있으면 그 대화로 이동해서 넣고, 없으면 `papers` 프로젝트에 새 대화를 열어 **논문 파일을 첨부한 뒤** 인용을 넣습니다.
- 일반 질문은 ChatGPT 입력창에 그대로 입력하면 됩니다.

입력창에 들어가는 형식:
```
[논문: <제목> · p.<쪽>]
> <선택한 문장>

(여기에 질문 입력)
```

"GPT 요약"은 ChatGPT가 답변을 생성하는 중이면 끝날 때까지 기다렸다가 보내고, 입력창에 작성 중인 글이 있으면 섞지 않도록 보내지 않습니다. 실패하면 Zotero에 알림이 뜹니다. 프롬프트 문구는 `zotero-plugin/bootstrap.js`의 `PROMPTS`에 있습니다.

### 논문 대화를 넣을 ChatGPT 프로젝트 바꾸기

기본값은 사이드바 이름이 `papers`인 프로젝트입니다. 바꾸려면 Zotero → 설정 → 고급 → 설정 편집기(Config Editor)에서 `extensions.askgpt.project`를 문자열로 추가합니다.

- 프로젝트 이름: 예) `My Papers` (대소문자 무시)
- 프로젝트 URL: 예) `https://chatgpt.com/g/g-p-…/project`. 사이드바에서 프로젝트를 못 찾을 때 씁니다.

이름으로 지정하면 처음 한 번 ChatGPT 사이드바에서 주소를 찾아(접혀 있으면 잠깐 열었다 닫음) `extensions.askgpt.projectUrls`에 기억합니다. 프로젝트를 지우고 같은 이름으로 다시 만들었다면 이 값을 지워 주세요.
- 빈 문자열: 프로젝트 없이 일반 새 대화

### 논문과 대화의 연결

- 새 대화가 만들어지면(요약을 보내거나, 인용 아래 질문을 보낸 순간) 그 대화 주소를 논문에 연결합니다.
- 연결 정보는 `<Zotero 데이터 폴더>/askgpt/chats.json`에 저장됩니다 (보통 `~/Zotero/askgpt/chats.json`). 이 컴퓨터에만 있고 **Zotero 동기화로 올라가지 않아서**, 그룹 라이브러리를 공유해도 다른 사람에게 보이지 않습니다.
- 연결된 대화를 ChatGPT에서 지우면, 다음에 열 때 감지해서 연결을 지우고 새 대화를 엽니다.

## 한계

- chatgpt.com 화면 구조가 바뀌면 동작이 깨질 수 있습니다 → [docs/chatgpt-dom.md](docs/chatgpt-dom.md).
- Zotero 패널은 Zotero 내장 브라우저라, ChatGPT의 봇 확인이나 로그인 팝업이 Chrome과 다르게 동작할 수 있습니다.
- chatgpt.com 탭이 여러 개 보이면 어느 탭이 받을지 정해지지 않습니다. 탭 하나만 쓰세요.
- 전송 도중 탭을 닫으면 그 작업은 사라집니다.
- 새 대화를 열어 둔 채 질문을 보내기 전에 다른 기존 대화로 옮겨 가면, 그 대화가 논문에 잘못 연결될 수 있습니다. 이럴 때는 우클릭 메뉴에서 연결을 해제하세요.

## 현재 상태

- 2026-12-11: 1단계(선택 질문, 요약 자동 첨부, `papers` 프로젝트) 작성. Zotero 10.0.9의 API는 앱 내부 코드로 확인했습니다. chatgpt.com 화면 요소는 Chrome에서 확인했고, 전송 클릭과 답변 생성 중 판정은 미확인입니다 ([docs/chatgpt-dom.md](docs/chatgpt-dom.md)). Zotero와 연결한 전체 흐름은 아직 실행해 보지 않았습니다.
- 2026-12-11: "Ask GPT" 하나로 통합(인용만 넣고 전송 안 함). Zotero 오른쪽 ChatGPT 패널 추가 — Zotero 10.0.9의 내부 코드로 API를 확인했지만 Zotero에서 실행해 보지는 않았습니다. 공유 driver의 인용 삽입은 Chrome 임시 채팅에서 확인.
- 2026-12-14: GitHub 공개 저장소와 `make release` 추가(v0.6.0부터 Zotero "업데이트 확인"으로 받음). Ask GPT가 새 대화를 열 때 논문을 첨부. 첨부는 모의 환경에서만 확인했습니다.
- 2026-12-14: 좁은 패널에서 ChatGPT 사이드바가 접혀 "프로젝트를 찾지 못했습니다"로 실패하던 문제 수정(v0.5.3): 접힌 사이드바를 잠깐 열어 찾고, 찾은 프로젝트 주소를 기억. 툴바 아이콘이 두 줄로 쌓이던 문제 수정(v0.5.2). 사이드바 동작은 로그아웃 화면에서만 확인했습니다.
- 2026-12-14: Zotero 패널 동작 확인(사용자). 툴바 버튼 아이콘화, 2단계(논문별 대화 연결, 로컬 JSON 저장, 우클릭 메뉴) 작성. 연결 흐름은 모의 환경에서만 확인했고 Zotero에서는 아직 실행해 보지 않았습니다.

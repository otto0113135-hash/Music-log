# 🎧 뮤직로그 (Music-log / M log)

나만의 음악 청취 통계, 한·미·일 차트 아카이브, 유튜브 뮤직(YouTube Music) 자동 플레이리스트 동기화, 그리고 주간·월간·연간 리캡 스토리를 한곳에서 즐기는 개인용 음악 대시보드 웹 앱입니다.

🔗 **웹 앱 바로가기:** [https://otto0113135-hash.github.io/Music-log/](https://otto0113135-hash.github.io/Music-log/)

---

## ✨ 주요 기능

* **📊 개인 청취 대시보드 & 파이썬 심층 인사이트**
  * ListenBrainz 실시간 연동(현재 재생 중, 오늘의 목표, 연속 스트릭, 28일 잔디, 시간대·요일별 리듬)
  * `build_insights.py` 기반 능력치 레이더, 음악 나이, 업적, 힙스터 지수, 계절·근무 리듬, 입덕사, 월드컵
* **🚗 드라이브 모드 & 랜덤 주크박스**
  * 차량·태블릿에서 원터치로 재생하는 **드라이브 전용 빅버튼 모드**
  * 한국(멜론)·미국(빌보드)·일본 역대 연도별 및 일간 플레이리스트 랜덤 재생
* **🔥 한·미·일 실시간 차트 & 아카이브**
  * Apple Music / iTunes TOP 100 실시간 조회 및 안 들어본 곡 필터
  * 매일 자동 누적되는 차트 순위 변동(▲▼/NEW), 역주행, 동시 차트인, 연·월별 트리 아카이브
* **🎬 스튜디오 (리캡 아카이브 & 이미지 생성)**
  * 주간·월간·연간 리캡 스토리 뷰어(BGM 미리듣기·PNG 저장·공유) 및 3×3 앨범 커버 콜라주
* **📱 PWA 앱 설치 & 텔레그램 알림**
  * Service Worker(`sw.js`) 기반 모바일 앱 설치 지원 (Network-First)
  * 최애 아티스트 신곡 감지 및 매주 월요일 주간 리캡 텔레그램 자동 알림

---

## 🗂️ 프로젝트 구조

```text
Music-log/
├── index.html                  # 메인 UI 뼈대
├── style.css                   # 테마 및 UI 스킨 (Spotify / Apple / YTM)
├── sw.js & manifest.json       # PWA 앱 설치 지원
├── js/
│   ├── core.js                 # 공통 상태, 설정, API 유틸
│   ├── home.js                 # 홈 대시보드, 주크박스, 잔디/리듬 차트
│   ├── discover.js             # 맞춤 추천, 신곡 레이더, 실시간 차트/아카이브
│   ├── melon.js                # 한·미·일 역대 연간 차트 탐색기
│   ├── recap.js                # 리캡 스토리 및 PNG/콜라주 스튜디오
│   ├── insights.js             # 파이썬 심층 인사이트 시각화
│   ├── drive.js                # 드라이브 전용 빅버튼 모드
│   └── main.js                 # 이벤트 바인딩 및 앱 초기화
├── sync_ytm.py                 # 일간 차트 수집 & YTM 플레이리스트 동기화
├── build_insights.py           # 청취 로그 심층 분석 (insights.json)
├── build_recap_archive.py      # 주간/월간/연간 리캡 아카이브 생성
├── build_*_playlists.py        # 한·미·일 역대 연간 YTM 플레이리스트 생성
├── notify_telegram.py          # 최애 신곡 & 주간 리캡 텔레그램 알림
└── .github/workflows/          # GitHub Actions 자동화 워크플로우
```

---

## ⚙️ 자동화 설정 (GitHub Secrets)

텔레그램 알림을 사용하려면 저장소의 **Settings → Secrets and variables → Actions**에 아래 2개를 등록하세요.

* `TG_TOKEN`: 텔레그램 봇 토큰
* `TG_CHAT_ID`: 알림을 받을 채팅방(본인) ID

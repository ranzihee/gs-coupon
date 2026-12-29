# 🎟️ GS 쿠폰 & 당근 관리함

이벤트 쿠폰의 **직접 사용**과 **당근 중고거래**를 모바일·PC에서 함께 관리하는 파스텔 웹앱(PWA)입니다.

- **완전 하이브리드 보안**: 바코드 원본 이미지는 휴대폰 보안 폴더 / 가린 항목에 보관하고, 앱에는 `보관 위치`와 `핀 뒷4자리`만 기록합니다.
- **GitHub 단일 계정 동기화**: 화면은 **GitHub Pages**로 무료 호스팅하고, 실제 쿠폰 데이터는 내 **비공개(Private) GitHub 저장소**(`data/coupons.json`)에 안전하게 분리 저장합니다.

---

## 구성 파일
- `index.html` — 메인 웹앱 UI 및 등록/수정·동기화 모달
- `styles.css` — 파스텔 배경 4종 + 라이트/다크 모드 반응형 스타일
- `app.js` — 칸반 보드, 전 컬럼 정렬 테이블, 상태별 카드 갤러리, 월별 정산, GitHub 비공개 저장소 자동 동기화
- `manifest.json` / `icon.svg` / `sw.js` — 스마트폰 홈 화면 추가(PWA) 지원

---

## GitHub 배포 & 모바일 연결 방법 (5분 완성)

### 1. 화면용 저장소(GitHub Pages) 만들기
1. GitHub에서 새 저장소 생성 (예: `gs-coupon`, Public)
2. 이 폴더의 파일들(`index.html`, `styles.css`, `app.js`, `manifest.json`, `icon.svg`, `sw.js`)을 업로드
3. 저장소 **Settings → Pages → Branch: `main` / `/ (root)` → Save**
4. 1~2분 뒤 생성되는 주소(`https://<깃허브아이디>.github.io/gs-coupon/`)로 PC·스마트폰 접속

### 2. 데이터용 비공개(Private) 저장소 만들기
1. GitHub에서 **Private(비공개)** 저장소 생성 (예: `gs-coupon-data`, `Add a README file` 체크)
2. 내 쿠폰 목록은 오직 이 비공개 저장소의 `data/coupons.json`에만 저장됩니다.

### 3. 전용 토큰(Fine-grained PAT) 발급
1. GitHub **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**
2. **Repository access**: `Only select repositories` → **`gs-coupon-data`만 선택**
3. **Permissions → Repository permissions → Contents**: `Read and write` 선택 후 생성

### 4. 앱에서 연결 & 스마트폰 홈 화면 추가
1. PC 또는 스마트폰에서 내 GitHub Pages 주소 접속
2. 상단 **`로컬 저장 (GitHub 미연결)`** 버튼 클릭 → 아이디, `gs-coupon-data`, 토큰 입력 → **설정 저장 & 동기화**
3. 모바일 브라우저 메뉴에서 **홈 화면에 추가**를 누르면 앱처럼 전체화면으로 실행됩니다.

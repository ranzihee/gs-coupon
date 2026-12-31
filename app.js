(() => {
  'use strict';

  const STORAGE_KEYS = {
    DATA: 'gs_coupon_data_v1',
    GH_CONFIG: 'gs_coupon_gh_config_v1',
    PASTEL: 'gs_coupon_pastel_v1',
    THEME: 'gs_coupon_theme_v1'
  };

  const STATUS_LIST = ['보유중', '판매중', '예약중', '사용완료', '판매완료', '만료'];
  const STATUS_ORDER = { '보유중': 1, '판매중': 2, '예약중': 3, '사용완료': 4, '판매완료': 5, '만료': 6 };

  const STATUS_META = {
    '보유중': { badge: 'tag-neutral', tint: 'col-tint-hold', dot: '⚪', desc: '쓸지 팔지 결정 전 (매장 사용 가능)' },
    '판매중': { badge: 'tag-warn', tint: 'col-tint-sell', dot: '🥕', desc: '당근 게시중 (본인 사용 금지)' },
    '예약중': { badge: 'tag-primary', tint: 'col-tint-reserve', dot: '🤝', desc: '구매자 약속·입금 대기' },
    '사용완료': { badge: 'tag-success', tint: 'col-tint-done', dot: '✅', desc: '본인 직접 사용' },
    '판매완료': { badge: 'tag-success', tint: 'col-tint-done', dot: '💰', desc: '당근 현금화 완료' },
    '만료': { badge: 'tag-error', tint: 'col-tint-hold', dot: '💀', desc: '기간 경과' }
  };

  const URGENT_LABELS = {
    dday: 'D-Day',
    status: '상태',
    name: '쿠폰명',
    acquired: '수신 날짜',
    expiry: '유효기간',
    listPrice: '정가',
    askPrice: '당근 희망가',
    storage: '보관 위치',
    source: '출처 / 회선',
    action: '추천 액션'
  };

  const SETTLE_LABELS = {
    acquired: '수신 날짜',
    completedDate: '완료일',
    status: '처분 방식',
    name: '쿠폰명',
    listPrice: '정가',
    soldPrice: '실제 판매가',
    rate: '현금화율',
    pinLast4: '핀 뒷4자리',
    memo: '거래/사용 메모'
  };

  // 앱 상태
  let coupons = [];
  let currentView = 'kanban';
  let currentPastel = 'pastel-peach';
  let currentTheme = 'light';
  let showDoneInKanban = false;
  let selectedMonth = getTodayStr().slice(0, 7); // 'YYYY-MM' 또는 'ALL'
  let editingId = null;
  let formStatus = '보유중';
  let karrotManuallyEdited = false;
  let urgentSort = { key: 'dday', dir: 'asc' };
  let settleSort = { key: 'completedDate', dir: 'desc' };

  // GitHub 동기화 상태
  let ghConfig = null; // { owner, repo, token, path }
  let ghFileSha = null;
  let syncQueue = Promise.resolve();

  // 유틸리티
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getTodayStr() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function getDefaultExpiryStr(daysAhead = 30) {
    const dt = new Date();
    dt.setDate(dt.getDate() + daysAhead);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function getTodayMidnight() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  function getDDay(expiryStr) {
    if (!expiryStr) return 9999;
    const parts = expiryStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return 9999;
    const exp = new Date(parts[0], parts[1] - 1, parts[2]);
    return Math.round((exp - getTodayMidnight()) / 86400000);
  }

  function won(n) {
    if (n === null || n === undefined || n === '' || isNaN(Number(n))) return '-';
    return Number(n).toLocaleString('ko-KR') + '원';
  }

  function getCashRate(c) {
    if (c.status !== '판매완료' || !c.listPrice || !c.soldPrice) return -1;
    return Math.round((Number(c.soldPrice) / Number(c.listPrice)) * 100);
  }

  function getDDayBadge(c) {
    if (c.status === '사용완료') return `<span class="pill tag-success">✅ 사용됨</span>`;
    if (c.status === '판매완료') return `<span class="pill tag-success">💰 판매됨</span>`;
    if (c.status === '만료') return `<span class="pill tag-error">💀 만료</span>`;
    const d = getDDay(c.expiry);
    if (d === 9999) return `<span class="pill tag-neutral">-</span>`;
    if (d < 0) return `<span class="pill tag-error">💀 만료 (D+${Math.abs(d)})</span>`;
    if (d === 0) return `<span class="pill tag-error">🔥 D-Day</span>`;
    if (d <= 3) return `<span class="pill tag-error">🔥 D-${d}</span>`;
    if (d <= 14) return `<span class="pill tag-warn">⚠️ D-${d}</span>`;
    return `<span class="pill tag-neutral">D-${d}</span>`;
  }

  function getRecommendation(c) {
    if (c.status === '사용완료' || c.status === '판매완료' || c.status === '만료') return '-';
    const d = getDDay(c.expiry);
    if (d < 0) return '💀 만료 처리 필요';
    if (c.status === '예약중') return '🤝 입금 확인 후 원본 전송';
    if (d <= 3) return '🔥 급처 인하 or 오늘 직접 사용';
    if (d <= 14 && c.status === '판매중') return '📉 당근 끌올 & 가격 인하 검토';
    if (d <= 14 && c.status === '보유중') return '⚡ 당근 등록 or 직접 사용 결정';
    return c.status === '판매중' ? '🥕 시세 유지 대기' : '📦 여유 있음';
  }

  function compareValues(a, b, dir) {
    const mul = dir === 'asc' ? 1 : -1;
    if (typeof a === 'number' && typeof b === 'number') return (a - b) * mul;
    return String(a ?? '').localeCompare(String(b ?? ''), 'ko') * mul;
  }

  function sortHeader(tableName, state, key, label, alignRight = false) {
    const active = state.key === key;
    const arrow = !active ? '⇅' : (state.dir === 'asc' ? '▲' : '▼');
    return `
      <button type="button" data-sort-table="${tableName}" data-sort-key="${key}"
        class="sort-btn ${alignRight ? 'right' : ''} ${active ? 'active' : ''}">
        <span>${label}</span>
        <span class="sort-arrow">${arrow}</span>
      </button>
    `;
  }

  // UTF-8 안전 Base64 변환
  function encodeBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function decodeBase64Utf8(b64) {
    const clean = b64.replace(/\s+/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  // 로컬 저장소 로드/세이브
  function loadLocalState() {
    try {
      const savedData = localStorage.getItem(STORAGE_KEYS.DATA);
      if (savedData) {
        const parsed = JSON.parse(savedData);
        if (Array.isArray(parsed)) coupons = parsed;
      }
    } catch (_) {
      coupons = [];
    }

    try {
      const savedGh = localStorage.getItem(STORAGE_KEYS.GH_CONFIG);
      if (savedGh) {
        const cfg = JSON.parse(savedGh);
        if (cfg && cfg.owner && cfg.repo && cfg.token) {
          ghConfig = {
            owner: cfg.owner.trim(),
            repo: cfg.repo.trim(),
            token: cfg.token.trim(),
            path: (cfg.path || 'data/coupons.json').replace(/^\/+/, '')
          };
        }
      }
    } catch (_) {
      ghConfig = null;
    }

    currentPastel = localStorage.getItem(STORAGE_KEYS.PASTEL) || 'pastel-peach';
    const savedTheme = localStorage.getItem(STORAGE_KEYS.THEME);
    if (savedTheme === 'dark' || savedTheme === 'light') {
      currentTheme = savedTheme;
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      currentTheme = 'dark';
    }
  }

  function saveLocalCoupons() {
    try {
      localStorage.setItem(STORAGE_KEYS.DATA, JSON.stringify(coupons));
    } catch (_) {}
  }

  // GitHub Private Repo API 동기화
  function setSyncIndicator(state, text) {
    const dot = document.getElementById('syncDot');
    const label = document.getElementById('syncLabel');
    const pullBtn = document.getElementById('btnPullSync');
    const icons = { idle: '⚪', synced: '🟢', syncing: '⏳', error: '🔴' };
    dot.textContent = icons[state] || '⚪';
    label.textContent = text;
    pullBtn.classList.toggle('hidden', !ghConfig);
  }

  function ghHeaders(token) {
    return {
      'Authorization': `Bearer ${token}`,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json'
    };
  }

  function ghFileUrl(cfg) {
    const encodedPath = cfg.path.split('/').map(encodeURIComponent).join('/');
    return `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}`;
  }

  async function pullFromGitHub(cfg = ghConfig, silent = false) {
    if (!cfg) {
      setSyncIndicator('idle', '로컬 저장 (GitHub 미연결)');
      return { ok: false, reason: 'no_config' };
    }

    setSyncIndicator('syncing', 'GitHub 불러오는 중...');
    try {
      const res = await fetch(`${ghFileUrl(cfg)}?t=${Date.now()}`, {
        method: 'GET',
        headers: ghHeaders(cfg.token),
        cache: 'no-store'
      });

      if (res.status === 404) {
        // 저장소는 존재하지만 데이터 파일이 아직 없는 초기 상태 → 저장소 접근 확인
        const repoRes = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`,
          { headers: ghHeaders(cfg.token), cache: 'no-store' }
        );
        if (!repoRes.ok) {
          throw new Error(`저장소에 접근할 수 없습니다 (${repoRes.status}). 아이디·저장소명·토큰 권한을 확인해 주세요.`);
        }
        ghFileSha = null;
        setSyncIndicator('synced', `GitHub 연결됨 (${cfg.repo} · 신규)`);
        return { ok: true, createdNew: true };
      }

      if (!res.ok) {
        throw new Error(`GitHub 인증/조회 오류 (${res.status})`);
      }

      const json = await res.json();
      ghFileSha = json.sha;
      const contentStr = decodeBase64Utf8(json.content || '');
      const parsed = JSON.parse(contentStr);
      const loadedCoupons = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.coupons) ? parsed.coupons : []);

      coupons = loadedCoupons;
      saveLocalCoupons();
      render();
      setSyncIndicator('synced', `GitHub 동기화됨 (${cfg.repo})`);
      if (!silent) showToast(`☁️ GitHub에서 ${coupons.length}건을 불러왔습니다`);
      return { ok: true, count: coupons.length };
    } catch (err) {
      setSyncIndicator('error', 'GitHub 동기화 오류');
      if (!silent) showToast(`동기화 실패: ${err.message}`);
      return { ok: false, error: err.message };
    }
  }

  function pushToGitHub(commitMsg = 'Update coupons') {
    if (!ghConfig) {
      setSyncIndicator('idle', '로컬 저장 (GitHub 미연결)');
      return Promise.resolve({ ok: true, localOnly: true });
    }

    syncQueue = syncQueue.then(async () => {
      setSyncIndicator('syncing', 'GitHub 저장 중...');
      const payload = JSON.stringify({
        version: 1,
        updatedAt: new Date().toISOString(),
        coupons
      }, null, 2);

      const attemptPut = async (sha) => {
        const body = {
          message: `${commitMsg} (${getTodayStr()})`,
          content: encodeBase64Utf8(payload)
        };
        if (sha) body.sha = sha;
        return fetch(ghFileUrl(ghConfig), {
          method: 'PUT',
          headers: ghHeaders(ghConfig.token),
          body: JSON.stringify(body)
        });
      };

      try {
        let res = await attemptPut(ghFileSha);

        // 다른 기기에서 먼저 수정해 SHA가 바뀐 경우 최신 SHA 조회 후 1회 재시도
        if (res.status === 409 || res.status === 422) {
          const latestRes = await fetch(`${ghFileUrl(ghConfig)}?t=${Date.now()}`, {
            headers: ghHeaders(ghConfig.token),
            cache: 'no-store'
          });
          if (latestRes.ok) {
            const latestJson = await latestRes.json();
            ghFileSha = latestJson.sha;
            res = await attemptPut(ghFileSha);
          }
        }

        if (!res.ok) {
          const errText = await res.text();
          throw new Error(`저장 실패 (${res.status}) ${errText.slice(0, 80)}`);
        }

        const result = await res.json();
        ghFileSha = result.content?.sha || ghFileSha;
        setSyncIndicator('synced', `GitHub 동기화됨 (${ghConfig.repo})`);
        return { ok: true };
      } catch (err) {
        setSyncIndicator('error', '로컬 저장됨 (GitHub 재시도 필요)');
        showToast(`로컬엔 저장됨 · GitHub 오류: ${err.message}`);
        return { ok: false, error: err.message };
      }
    });

    return syncQueue;
  }

  // 테마 & 파스텔 적용
  function applyVisualSettings() {
    document.body.classList.remove('pastel-peach', 'pastel-mint', 'pastel-lemon', 'pastel-none');
    document.body.classList.add(currentPastel);
    document.documentElement.setAttribute('data-theme', currentTheme);

    document.querySelectorAll('.pastel-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.pastel === currentPastel);
    });

    const themeBtn = document.getElementById('btnThemeToggle');
    themeBtn.textContent = currentTheme === 'dark' ? '☀️ 라이트' : '🌙 다크';
  }

  // 상단 요약 카드 갱신
  function updateSummary() {
    const active = coupons.filter((c) => ['보유중', '판매중', '예약중'].includes(c.status));
    const urgent = active.filter((c) => getDDay(c.expiry) <= 7);
    const urgentVal = urgent.reduce((s, c) => s + (Number(c.listPrice) || 0), 0);

    document.getElementById('statUrgentCount').textContent = `${urgent.length}건`;
    document.getElementById('statUrgentValue').textContent = `정가 ${won(urgentVal)}`;
    document.getElementById('statUrgentBadge').textContent = urgent.length > 0 ? '확인 필요' : '여유';

    const selling = coupons.filter((c) => c.status === '판매중');
    const reserved = coupons.filter((c) => c.status === '예약중');
    const marketVal = [...selling, ...reserved].reduce((s, c) => s + (Number(c.askPrice) || Number(c.listPrice) || 0), 0);

    document.getElementById('statMarketCount').textContent = `판매 ${selling.length} · 예약 ${reserved.length}`;
    document.getElementById('statMarketValue').textContent = `예상 ${won(marketVal)}`;

    const nowYm = getTodayStr().slice(0, 7);
    const nowMonthNum = Number(nowYm.split('-')[1]);
    const doneThisMonth = coupons.filter((c) =>
      ['판매완료', '사용완료'].includes(c.status) && (c.completedDate || '').startsWith(nowYm)
    );
    const targetDone = doneThisMonth.length > 0
      ? doneThisMonth
      : coupons.filter((c) => ['판매완료', '사용완료'].includes(c.status));
    const labelPrefix = doneThisMonth.length > 0 ? `💰 ${nowMonthNum}월 정산` : '💰 누적 정산';

    const sold = targetDone.filter((c) => c.status === '판매완료');
    const used = targetDone.filter((c) => c.status === '사용완료');
    const cashTotal = sold.reduce((s, c) => s + (Number(c.soldPrice) || 0), 0);
    const ratedSold = sold.filter((c) => Number(c.listPrice) > 0 && Number(c.soldPrice) > 0);
    const ratedSoldCash = ratedSold.reduce((s, c) => s + Number(c.soldPrice), 0);
    const ratedSoldList = ratedSold.reduce((s, c) => s + Number(c.listPrice), 0);
    const rate = ratedSoldList > 0 ? Math.round((ratedSoldCash / ratedSoldList) * 100) : null;
    const savedTotal = used.reduce((s, c) => s + (Number(c.listPrice) || 0), 0);

    document.getElementById('statMonthLabel').textContent = labelPrefix;
    document.getElementById('statCashTotal').textContent = won(cashTotal);
    document.getElementById('statCashRate').textContent = rate !== null ? `현금화율 ${rate}%` : '정가 미입력';
    document.getElementById('statSavedBrief').textContent = `직접 사용 절약 ${won(savedTotal)}`;
    document.getElementById('statBenefitTotal').textContent = `총 이벤트 혜택: ${won(cashTotal + savedTotal)} (판매 ${sold.length} · 사용 ${used.length})`;
  }

  function getFilteredCoupons() {
    const cat = document.getElementById('filterCategory').value;
    const q = document.getElementById('searchInput').value.trim().toLowerCase();
    return coupons.filter((c) => {
      if (cat !== 'ALL' && c.category !== cat) return false;
      if (q) {
        const hay = `${c.name} ${c.brand} ${c.category} ${c.source} ${c.line} ${c.storage} ${c.pinLast4} ${c.memo}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  // 뷰 1: 거래 칸반 보드
  function renderKanban(list) {
    const cols = showDoneInKanban
      ? ['보유중', '판매중', '예약중', '사용완료', '판매완료']
      : ['보유중', '판매중', '예약중'];

    const colsClass = cols.length === 3 ? 'cols-3' : 'cols-5';

    return `
      <div class="board-grid ${colsClass}">
        ${cols.map((status) => {
          const items = list
            .filter((c) => c.status === status)
            .sort((a, b) => getDDay(a.expiry) - getDDay(b.expiry));
          const totalList = items.reduce((s, c) => s + (Number(c.listPrice) || 0), 0);
          const meta = STATUS_META[status];
          return `
            <div class="board-col ${meta.tint}">
              <div class="col-head">
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="pill ${meta.badge}">${meta.dot} ${status}</span>
                  <span class="tabular" style="font-size:12px;color:var(--text-muted);">${items.length}</span>
                </div>
                <span class="tabular" style="font-size:12px;color:var(--text-muted);">${won(totalList)}</span>
              </div>
              <div class="card-stack">
                ${items.length === 0
                  ? `<div class="empty-box">항목 없음</div>`
                  : items.map((c) => `
                    <button type="button" data-open-coupon="${esc(c.id)}" class="coupon-card">
                      <div class="coupon-card-title">${esc(c.name)}</div>
                      <div class="coupon-card-meta">
                        ${getDDayBadge(c)}
                        <span class="pill tag-neutral">${esc(c.storage || '보안 폴더')}</span>
                        ${c.pinLast4 ? `<span class="mono" style="font-size:12px;color:var(--text-muted);">#${esc(c.pinLast4)}</span>` : ''}
                      </div>
                      <div class="coupon-card-row coupon-card-divider tabular">
                        <span style="color:var(--text-muted);">정가 ${won(c.listPrice)}</span>
                        <strong>${c.status === '판매완료' ? `판매 ${won(c.soldPrice)}` : (c.askPrice ? `희망 ${won(c.askPrice)}` : '직접사용')}</strong>
                      </div>
                      <div class="coupon-card-sub tabular">📥 수신 ${esc(c.acquired || '-')} · 만료 ~${esc(c.expiry || '-')}</div>
                      <div class="coupon-card-sub">📌 ${esc(c.source || '이벤트')} · ${esc(c.line || '본회선')}</div>
                    </button>
                  `).join('')}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  // 뷰 2: 유효기간 임박 테이블 (전 컬럼 오름/내림차순)
  function getUrgentSortVal(c, key) {
    switch (key) {
      case 'dday': return getDDay(c.expiry);
      case 'status': return STATUS_ORDER[c.status] || 99;
      case 'name': return c.name || '';
      case 'acquired': return c.acquired || '';
      case 'expiry': return c.expiry || '';
      case 'listPrice': return Number(c.listPrice) || 0;
      case 'askPrice': return Number(c.askPrice) || 0;
      case 'storage': return c.storage || '';
      case 'source': return `${c.source || ''} ${c.line || ''}`;
      case 'action': return getRecommendation(c);
      default: return getDDay(c.expiry);
    }
  }

  function renderUrgentTable(list) {
    const items = list
      .filter((c) => ['보유중', '판매중', '예약중'].includes(c.status))
      .sort((a, b) => compareValues(getUrgentSortVal(a, urgentSort.key), getUrgentSortVal(b, urgentSort.key), urgentSort.dir));

    if (items.length === 0) {
      return `<div class="empty-box">진행 중인 쿠폰이 없습니다. 우측 상단 <strong>+ 새 쿠폰 등록</strong>으로 추가해 보세요!</div>`;
    }

    const sumList = items.reduce((s, c) => s + (Number(c.listPrice) || 0), 0);
    const sumAsk = items.reduce((s, c) => s + (Number(c.askPrice) || 0), 0);

    return `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>${sortHeader('urgent', urgentSort, 'dday', 'D-Day')}</th>
              <th>${sortHeader('urgent', urgentSort, 'status', '상태')}</th>
              <th>${sortHeader('urgent', urgentSort, 'name', '쿠폰명')}</th>
              <th>${sortHeader('urgent', urgentSort, 'acquired', '수신 날짜')}</th>
              <th>${sortHeader('urgent', urgentSort, 'expiry', '유효기간')}</th>
              <th class="text-right">${sortHeader('urgent', urgentSort, 'listPrice', '정가', true)}</th>
              <th class="text-right">${sortHeader('urgent', urgentSort, 'askPrice', '당근 희망가', true)}</th>
              <th>${sortHeader('urgent', urgentSort, 'storage', '보관 위치')}</th>
              <th>핀 뒷4자리</th>
              <th>${sortHeader('urgent', urgentSort, 'source', '출처 / 회선')}</th>
              <th>${sortHeader('urgent', urgentSort, 'action', '추천 액션')}</th>
            </tr>
          </thead>
          <tbody>
            ${items.map((c) => `
              <tr data-open-coupon="${esc(c.id)}">
                <td>${getDDayBadge(c)}</td>
                <td><span class="pill ${STATUS_META[c.status].badge}">${STATUS_META[c.status].dot} ${esc(c.status)}</span></td>
                <td><strong>${esc(c.name)}</strong></td>
                <td class="tabular" style="color:var(--text-muted);">${esc(c.acquired || '-')}</td>
                <td class="tabular">${esc(c.expiry || '-')} ${c.extendable ? '<span style="color:var(--primary);">(연장)</span>' : ''}</td>
                <td class="text-right tabular">${won(c.listPrice)}</td>
                <td class="text-right tabular"><strong>${won(c.askPrice)}</strong></td>
                <td><span class="pill tag-neutral">${esc(c.storage || '-')}</span></td>
                <td class="mono" style="color:var(--text-muted);">${c.pinLast4 ? `•••• ${esc(c.pinLast4)}` : '-'}</td>
                <td style="color:var(--text-muted);">${esc(c.source || '-')} · ${esc(c.line || '본회선')}</td>
                <td>${esc(getRecommendation(c))}</td>
              </tr>
            `).join('')}
          </tbody>
          <tfoot>
            <tr class="tabular">
              <td colspan="5">진행중 합계 (${items.length}건)</td>
              <td class="text-right">${won(sumList)}</td>
              <td class="text-right">${won(sumAsk)}</td>
              <td colspan="4"></td>
            </tr>
          </tfoot>
        </table>
      </div>
    `;
  }

  // 뷰 3: 월별 정산 (월 선택 + 전 컬럼 오름/내림차순)
  function getAvailableMonths(allDone) {
    const currentYm = getTodayStr().slice(0, 7);
    const set = new Set([currentYm]);
    allDone.forEach((c) => {
      const ym = (c.completedDate || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }

  function formatYmLabel(ym) {
    if (ym === 'ALL') return '전체 기간';
    const [y, m] = ym.split('-');
    return `${y}년 ${Number(m)}월`;
  }

  function shiftMonth(ym, delta) {
    const base = ym === 'ALL' ? getTodayStr().slice(0, 7) : ym;
    const [y, m] = base.split('-').map(Number);
    const dt = new Date(y, m - 1 + delta, 1);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
  }

  function getSettleSortVal(c, key) {
    switch (key) {
      case 'acquired': return c.acquired || '';
      case 'completedDate': return c.completedDate || '';
      case 'status': return STATUS_ORDER[c.status] || 99;
      case 'name': return c.name || '';
      case 'listPrice': return Number(c.listPrice) || 0;
      case 'soldPrice': return c.status === '판매완료' ? (Number(c.soldPrice) || 0) : -1;
      case 'rate': return getCashRate(c);
      case 'pinLast4': return c.pinLast4 || '';
      case 'memo': return c.memo || '';
      default: return c.completedDate || '';
    }
  }

  function renderSettlement(list) {
    const allDone = list.filter((c) => ['판매완료', '사용완료'].includes(c.status));
    const months = getAvailableMonths(allDone);
    if (selectedMonth !== 'ALL' && !months.includes(selectedMonth)) {
      months.push(selectedMonth);
      months.sort((a, b) => b.localeCompare(a));
    }

    const done = allDone
      .filter((c) => selectedMonth === 'ALL' || (c.completedDate || '').startsWith(selectedMonth))
      .sort((a, b) => compareValues(getSettleSortVal(a, settleSort.key), getSettleSortVal(b, settleSort.key), settleSort.dir));

    const totalList = done.reduce((s, c) => s + (Number(c.listPrice) || 0), 0);
    const sold = done.filter((c) => c.status === '판매완료');
    const used = done.filter((c) => c.status === '사용완료');
    const totalSold = sold.reduce((s, c) => s + (Number(c.soldPrice) || 0), 0);
    const ratedSold = sold.filter((c) => Number(c.listPrice) > 0 && Number(c.soldPrice) > 0);
    const ratedSoldCash = ratedSold.reduce((s, c) => s + Number(c.soldPrice), 0);
    const ratedSoldList = ratedSold.reduce((s, c) => s + Number(c.listPrice), 0);
    const avgRateText = ratedSoldList > 0 ? `${Math.round((ratedSoldCash / ratedSoldList) * 100)}%` : '-';
    const totalUsed = used.reduce((s, c) => s + (Number(c.listPrice) || 0), 0);

    const monthBarHtml = `
      <div class="month-bar">
        <div class="month-controls">
          <button id="btnPrevMonth" type="button" class="btn btn-sm" title="이전 달">◀</button>
          <select id="selectSettleMonth" class="select tabular" aria-label="정산 월 선택">
            <option value="ALL" ${selectedMonth === 'ALL' ? 'selected' : ''}>전체 기간 (${allDone.length}건)</option>
            ${months.map((ym) => {
              const cnt = allDone.filter((c) => (c.completedDate || '').startsWith(ym)).length;
              return `<option value="${ym}" ${selectedMonth === ym ? 'selected' : ''}>${formatYmLabel(ym)} (${cnt}건)</option>`;
            }).join('')}
          </select>
          <button id="btnNextMonth" type="button" class="btn btn-sm" title="다음 달">▶</button>
        </div>
        <div class="month-controls">
          <button id="btnThisMonth" type="button" class="chip-btn ${selectedMonth === getTodayStr().slice(0, 7) ? 'active' : ''}">이번 달</button>
          <button id="btnAllMonths" type="button" class="chip-btn ${selectedMonth === 'ALL' ? 'active' : ''}">전체 보기</button>
        </div>
      </div>
    `;

    const summaryHtml = `
      <div class="settle-summary">
        <div class="settle-box">
          <div style="font-size:12px;color:var(--text-muted);">${esc(formatYmLabel(selectedMonth))} 당근 현금 수익</div>
          <div class="tabular" style="font-size:19px;font-weight:800;color:var(--success);margin-top:2px;">${won(totalSold)}</div>
          <div class="tabular" style="font-size:12px;color:var(--text-muted);">판매 ${sold.length}건 · 평균 현금화율 ${avgRateText}</div>
        </div>
        <div class="settle-box">
          <div style="font-size:12px;color:var(--text-muted);">${esc(formatYmLabel(selectedMonth))} 직접 사용 절약</div>
          <div class="tabular" style="font-size:19px;font-weight:800;margin-top:2px;">${won(totalUsed)}</div>
          <div class="tabular" style="font-size:12px;color:var(--text-muted);">직접 사용 ${used.length}건 (정가 기준)</div>
        </div>
        <div class="settle-box">
          <div style="font-size:12px;color:var(--text-muted);">${esc(formatYmLabel(selectedMonth))} 총 이벤트 성과</div>
          <div class="tabular" style="font-size:19px;font-weight:800;color:var(--primary);margin-top:2px;">${won(totalSold + totalUsed)}</div>
          <div class="tabular" style="font-size:12px;color:var(--text-muted);">완료 총 ${done.length}건</div>
        </div>
      </div>
    `;

    if (done.length === 0) {
      return monthBarHtml + summaryHtml + `<div class="empty-box">${esc(formatYmLabel(selectedMonth))}에 완료된 쿠폰이 없습니다. 다른 월을 선택하거나 <strong>전체 보기</strong>를 눌러 확인하세요.</div>`;
    }

    return monthBarHtml + summaryHtml + `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>${sortHeader('settle', settleSort, 'acquired', '수신 날짜')}</th>
              <th>${sortHeader('settle', settleSort, 'completedDate', '완료일')}</th>
              <th>${sortHeader('settle', settleSort, 'status', '처분 방식')}</th>
              <th>${sortHeader('settle', settleSort, 'name', '쿠폰명')}</th>
              <th class="text-right">${sortHeader('settle', settleSort, 'listPrice', '정가', true)}</th>
              <th class="text-right">${sortHeader('settle', settleSort, 'soldPrice', '실제 판매가', true)}</th>
              <th class="text-right">${sortHeader('settle', settleSort, 'rate', '현금화율', true)}</th>
              <th>${sortHeader('settle', settleSort, 'pinLast4', '핀 뒷4자리')}</th>
              <th>${sortHeader('settle', settleSort, 'memo', '거래/사용 메모')}</th>
            </tr>
          </thead>
          <tbody>
            ${done.map((c) => {
              const r = getCashRate(c);
              return `
                <tr data-open-coupon="${esc(c.id)}">
                  <td class="tabular" style="color:var(--text-muted);">${esc(c.acquired || '-')}</td>
                  <td class="tabular">${esc(c.completedDate || '-')}</td>
                  <td><span class="pill ${STATUS_META[c.status].badge}">${STATUS_META[c.status].dot} ${esc(c.status)}</span></td>
                  <td><strong>${esc(c.name)}</strong></td>
                  <td class="text-right tabular">${Number(c.listPrice) > 0 ? won(c.listPrice) : '-'}</td>
                  <td class="text-right tabular" style="font-weight:700;color:${c.status === '판매완료' ? 'var(--success)' : 'var(--text-muted)'};">
                    ${c.status === '판매완료' ? won(c.soldPrice) : '-'}
                  </td>
                  <td class="text-right tabular">${r >= 0 ? `${r}%` : '-'}</td>
                  <td class="mono" style="color:var(--text-muted);">${c.pinLast4 ? `•••• ${esc(c.pinLast4)}` : '-'}</td>
                  <td style="color:var(--text-muted);max-width:240px;overflow:hidden;text-overflow:ellipsis;" title="${esc(c.memo || '')}">${esc((c.memo || '-').replace(/\s+/g, ' '))}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
          <tfoot>
            <tr class="tabular">
              <td colspan="4">${esc(formatYmLabel(selectedMonth))} 합계 (${done.length}건)</td>
              <td class="text-right">${totalList > 0 ? won(totalList) : '-'}</td>
              <td class="text-right" style="color:var(--success);">${won(totalSold)}</td>
              <td class="text-right">${avgRateText}</td>
              <td colspan="2"></td>
            </tr>
          </tfoot>
        </table>
      </div>
    `;
  }

  // 뷰 힌트 바 렌더링
  function renderViewHint() {
    const hint = document.getElementById('viewHint');
    if (currentView === 'kanban') {
      hint.innerHTML = `
        <span>📌 상태별 칸반 · 카드를 눌러 상태 변경·수정·당근 판매글 복사</span>
        <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;color:var(--text);">
          <input id="chkShowDoneKanban" type="checkbox" ${showDoneInKanban ? 'checked' : ''} />
          완료 컬럼(사용완료/판매완료) 함께 보기
        </label>
      `;
    } else if (currentView === 'urgent') {
      hint.innerHTML = `
        <span>⏰ 진행중 쿠폰만 표시 · 열 제목 클릭 시 오름차순(▲)/내림차순(▼) 전환</span>
        <span class="pill tag-neutral">정렬: ${esc(URGENT_LABELS[urgentSort.key])} (${urgentSort.dir === 'asc' ? '오름차순 ▲' : '내림차순 ▼'})</span>
      `;
    } else {
      hint.innerHTML = `
        <span>💰 월별 당근 현금 수익 &amp; 직접 사용 절약 정산 · 열 제목 클릭 시 오름/내림차순 정렬</span>
        <span class="pill tag-neutral">정렬: ${esc(SETTLE_LABELS[settleSort.key])} (${settleSort.dir === 'asc' ? '오름차순 ▲' : '내림차순 ▼'})</span>
      `;
    }
  }

  function render() {
    applyVisualSettings();
    updateSummary();

    document.querySelectorAll('.view-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === currentView);
    });

    renderViewHint();
    const list = getFilteredCoupons();
    const container = document.getElementById('viewContainer');

    if (currentView === 'kanban') container.innerHTML = renderKanban(list);
    else if (currentView === 'urgent') container.innerHTML = renderUrgentTable(list);
    else container.innerHTML = renderSettlement(list);

    // 동적 바인딩
    const chkK = document.getElementById('chkShowDoneKanban');
    if (chkK) chkK.addEventListener('change', (e) => { showDoneInKanban = e.target.checked; render(); });

    const selMonth = document.getElementById('selectSettleMonth');
    if (selMonth) selMonth.addEventListener('change', (e) => { selectedMonth = e.target.value; render(); });

    const btnPrevM = document.getElementById('btnPrevMonth');
    if (btnPrevM) btnPrevM.addEventListener('click', () => { selectedMonth = shiftMonth(selectedMonth, -1); render(); });

    const btnNextM = document.getElementById('btnNextMonth');
    if (btnNextM) btnNextM.addEventListener('click', () => { selectedMonth = shiftMonth(selectedMonth, 1); render(); });

    const btnThisM = document.getElementById('btnThisMonth');
    if (btnThisM) btnThisM.addEventListener('click', () => { selectedMonth = getTodayStr().slice(0, 7); render(); });

    const btnAllM = document.getElementById('btnAllMonths');
    if (btnAllM) btnAllM.addEventListener('click', () => { selectedMonth = 'ALL'; render(); });

    container.querySelectorAll('[data-open-coupon]').forEach((el) => {
      el.addEventListener('click', () => openCouponDialog(el.dataset.openCoupon));
    });

    container.querySelectorAll('[data-sort-table]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tbl = btn.dataset.sortTable;
        const key = btn.dataset.sortKey;
        const st = tbl === 'urgent' ? urgentSort : settleSort;
        if (st.key === key) st.dir = st.dir === 'asc' ? 'desc' : 'asc';
        else { st.key = key; st.dir = 'asc'; }
        render();
      });
    });
  }

  // 쿠폰 등록/수정 모달
  const couponDialog = document.getElementById('couponDialog');

  function renderStatusChoices() {
    const grid = document.getElementById('statusChoiceGrid');
    grid.innerHTML = STATUS_LIST.map((st) => `
      <button type="button" data-pick-status="${st}" class="status-choice ${formStatus === st ? 'selected' : ''}">
        ${STATUS_META[st].dot} ${st}
      </button>
    `).join('');

    grid.querySelectorAll('[data-pick-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        formStatus = btn.dataset.pickStatus;
        if (['판매완료', '사용완료'].includes(formStatus) && !document.getElementById('fCompletedDate').value) {
          document.getElementById('fCompletedDate').value = getTodayStr();
        }
        if (formStatus === '판매완료' && !document.getElementById('fSoldPrice').value) {
          const ask = document.getElementById('fAskPrice').value;
          if (ask) document.getElementById('fSoldPrice').value = ask;
        }
        renderStatusChoices();
        updateKarrotPreview();
      });
    });
  }

  function extractUsageGuideFromMemo(memoText) {
    if (!memoText) return '';
    return String(memoText)
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter((line) => !/^\s*발신\s*[:：]/.test(line))
      .join('\n')
      .trim();
  }

  function buildKarrotText() {
    const name = document.getElementById('fName').value.trim() || '(쿠폰명)';
    const lp = document.getElementById('fListPrice').value;
    const ap = document.getElementById('fAskPrice').value || lp;
    const exp = document.getElementById('fExpiry').value || 'YYYY-MM-DD';
    const ext = document.getElementById('fExtendable').checked ? ' (연장 가능)' : '';
    const guide = extractUsageGuideFromMemo(document.getElementById('fMemo').value);

    const lines = [
      `[판매] ${name} 기프티콘`,
      `• 정가: ${lp ? won(lp) : '-'} → 판매가: ${ap ? won(ap) : '-'}`,
      `• 유효기간: ${exp}까지${ext}`,
      `• 입금 확인 후 바로 쿠폰(바코드) 보내드립니다!`
    ];

    if (guide) {
      const hasHeader = /^(\[?(이용\s*안내|사용\s*방법|쿠폰\s*코드\s*사용\s*방법|주의\s*사항)\]?)/.test(guide);
      lines.push('');
      lines.push(hasHeader ? guide : `[이용안내]\n${guide}`);
    }

    return lines.join('\n');
  }

  function syncKarrotBadge() {
    const badge = document.getElementById('karrotEditedBadge');
    if (badge) badge.classList.toggle('hidden', !karrotManuallyEdited);
  }

  function updateKarrotPreview(force = false) {
    if (karrotManuallyEdited && !force) return;
    if (force) karrotManuallyEdited = false;
    document.getElementById('karrotPreview').value = buildKarrotText();
    syncKarrotBadge();
  }

  function openCouponDialog(id = null) {
    editingId = id;
    const c = id ? coupons.find((x) => String(x.id) === String(id)) : null;

    document.getElementById('formTitle').textContent = c ? '쿠폰 수정 / 상태 변경' : '+ 새 쿠폰 등록';
    document.getElementById('btnDeleteCoupon').classList.toggle('hidden', !c);

    document.getElementById('fName').value = c?.name || '';
    document.getElementById('fBrand').value = c?.brand || '';
    document.getElementById('fCategory').value = c?.category || '카페/디저트';
    formStatus = c?.status || '보유중';
    document.getElementById('fAcquired').value = c?.acquired || getTodayStr();
    document.getElementById('fExpiry').value = c?.expiry || getDefaultExpiryStr(30);
    document.getElementById('fListPrice').value = c?.listPrice ?? '';
    document.getElementById('fAskPrice').value = c?.askPrice ?? '';
    document.getElementById('fSoldPrice').value = c?.soldPrice ?? '';
    document.getElementById('fCompletedDate').value = c?.completedDate || '';
    document.getElementById('fStorage').value = c?.storage || '삼성 보안 폴더';
    document.getElementById('fPinLast4').value = c?.pinLast4 || '';
    document.getElementById('fSource').value = c?.source || '';
    document.getElementById('fLine').value = c?.line || '본회선';
    document.getElementById('fExtendable').checked = Boolean(c?.extendable);
    document.getElementById('fMemo').value = c?.memo || '';

    renderStatusChoices();
    const savedKarrot = (c?.karrotText || '').trim();
    if (savedKarrot) {
      karrotManuallyEdited = true;
      document.getElementById('karrotPreview').value = savedKarrot;
      syncKarrotBadge();
    } else {
      karrotManuallyEdited = false;
      updateKarrotPreview(true);
    }
    couponDialog.showModal();
  }

  function closeCouponDialog() {
    if (couponDialog.open) couponDialog.close();
  }

  // GitHub 설정 모달
  const syncDialog = document.getElementById('syncDialog');

  function openSyncDialog() {
    document.getElementById('ghOwner').value = ghConfig?.owner || '';
    document.getElementById('ghRepo').value = ghConfig?.repo || 'gs-coupon-data';
    document.getElementById('ghToken').value = ghConfig?.token || '';
    document.getElementById('ghPath').value = ghConfig?.path || 'data/coupons.json';
    document.getElementById('btnDisconnectGh').classList.toggle('hidden', !ghConfig);
    const resBox = document.getElementById('syncTestResult');
    resBox.classList.add('hidden');
    resBox.textContent = '';
    syncDialog.showModal();
  }

  function closeSyncDialog() {
    if (syncDialog.open) syncDialog.close();
  }

  function readSyncFormConfig() {
    const owner = document.getElementById('ghOwner').value.trim();
    const repo = document.getElementById('ghRepo').value.trim();
    const token = document.getElementById('ghToken').value.trim();
    const path = (document.getElementById('ghPath').value.trim() || 'data/coupons.json').replace(/^\/+/, '');
    if (!owner || !repo || !token) return null;
    return { owner, repo, token, path };
  }

  // 토스트
  let toastTimer = null;
  function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  // 클립보드 복사 (모바일 Safari 포함 fallback)
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    }
  }

  // 이벤트 등록
  function bindGlobalEvents() {
    // 탭 전환
    document.querySelectorAll('.view-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentView = btn.dataset.view;
        render();
      });
    });

    // 파스텔 배경 전환
    document.querySelectorAll('.pastel-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentPastel = btn.dataset.pastel;
        localStorage.setItem(STORAGE_KEYS.PASTEL, currentPastel);
        applyVisualSettings();
      });
    });

    // 다크/라이트 토글
    document.getElementById('btnThemeToggle').addEventListener('click', () => {
      currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
      localStorage.setItem(STORAGE_KEYS.THEME, currentTheme);
      applyVisualSettings();
    });

    // 필터 & 검색
    document.getElementById('filterCategory').addEventListener('change', render);
    document.getElementById('searchInput').addEventListener('input', render);

    // 쿠폰 추가/닫기
    document.getElementById('btnOpenAdd').addEventListener('click', () => openCouponDialog(null));
    document.getElementById('btnCloseCouponDialog').addEventListener('click', closeCouponDialog);
    document.getElementById('btnCancelCoupon').addEventListener('click', closeCouponDialog);
    couponDialog.addEventListener('click', (e) => {
      if (e.target === couponDialog) closeCouponDialog();
    });

    // 빠른 브랜드 칩
    document.querySelectorAll('#quickBrandChips [data-qbrand]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('fBrand').value = btn.dataset.qbrand;
        document.getElementById('fCategory').value = btn.dataset.qcat;
        const nameEl = document.getElementById('fName');
        if (!nameEl.value.trim()) nameEl.value = `${btn.dataset.qbrand} `;
        nameEl.focus();
        updateKarrotPreview();
      });
    });

    // 할인율 빠른 계산 버튼
    document.querySelectorAll('#discountChips [data-rate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lp = Number(document.getElementById('fListPrice').value);
        if (!lp) {
          showToast('먼저 정가를 입력해 주세요');
          return;
        }
        const rate = Number(btn.dataset.rate);
        const calc = Math.round((lp * rate) / 100) * 100;
        document.getElementById('fAskPrice').value = calc;
        updateKarrotPreview();
      });
    });

    ['fName', 'fListPrice', 'fAskPrice', 'fExpiry', 'fExtendable', 'fMemo'].forEach((id) => {
      document.getElementById(id).addEventListener('input', () => updateKarrotPreview(false));
      document.getElementById(id).addEventListener('change', () => updateKarrotPreview(false));
    });

    // 당근 판매글 직접 수정 감지
    document.getElementById('karrotPreview').addEventListener('input', () => {
      karrotManuallyEdited = true;
      syncKarrotBadge();
    });

    // 당근 판매글 다시 생성
    document.getElementById('btnResetKarrot').addEventListener('click', () => {
      updateKarrotPreview(true);
      showToast('🥕 당근 판매글을 다시 생성했습니다');
    });

    // 당근 판매글 복사
    document.getElementById('btnCopyKarrot').addEventListener('click', async () => {
      const text = document.getElementById('karrotPreview').value;
      await copyText(text);
      showToast('🥕 당근 판매글을 복사했습니다');
    });

    // 쿠폰 저장
    document.getElementById('couponForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = document.getElementById('fName').value.trim();
      if (!name) return;

      const listPriceRaw = document.getElementById('fListPrice').value;
      const askPriceRaw = document.getElementById('fAskPrice').value;
      const soldPriceRaw = document.getElementById('fSoldPrice').value;
      const completedDateRaw = document.getElementById('fCompletedDate').value;
      const karrotValue = document.getElementById('karrotPreview').value.trim();

      const record = {
        id: editingId || `cp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        brand: document.getElementById('fBrand').value.trim() || '기타',
        category: document.getElementById('fCategory').value,
        status: formStatus,
        acquired: document.getElementById('fAcquired').value || getTodayStr(),
        expiry: document.getElementById('fExpiry').value,
        extendable: document.getElementById('fExtendable').checked,
        listPrice: listPriceRaw !== '' ? Number(listPriceRaw) : 0,
        askPrice: askPriceRaw !== '' ? Number(askPriceRaw) : null,
        soldPrice: soldPriceRaw !== '' ? Number(soldPriceRaw) : null,
        completedDate: completedDateRaw || (['판매완료', '사용완료'].includes(formStatus) ? getTodayStr() : null),
        storage: document.getElementById('fStorage').value,
        pinLast4: document.getElementById('fPinLast4').value.trim(),
        source: document.getElementById('fSource').value.trim(),
        line: document.getElementById('fLine').value,
        memo: document.getElementById('fMemo').value.trim(),
        karrotText: karrotManuallyEdited ? karrotValue : '',
        updatedAt: new Date().toISOString()
      };

      if (editingId) {
        coupons = coupons.map((x) => (String(x.id) === String(editingId) ? record : x));
      } else {
        coupons.unshift(record);
      }

      saveLocalCoupons();
      closeCouponDialog();
      render();
      showToast(ghConfig ? '저장 완료 · GitHub 동기화 중...' : '저장되었습니다 (로컬)');
      pushToGitHub(editingId ? `Update coupon: ${name}` : `Add coupon: ${name}`);
    });

    // 쿠폰 삭제
    document.getElementById('btnDeleteCoupon').addEventListener('click', () => {
      if (!editingId) return;
      const target = coupons.find((x) => String(x.id) === String(editingId));
      if (!confirm(`"${target?.name || '이 쿠폰'}"을(를) 삭제할까요?`)) return;
      coupons = coupons.filter((x) => String(x.id) !== String(editingId));
      saveLocalCoupons();
      closeCouponDialog();
      render();
      showToast('쿠폰을 삭제했습니다');
      pushToGitHub(`Delete coupon: ${target?.name || editingId}`);
    });

    // GitHub 설정 모달 이벤트
    document.getElementById('btnOpenSync').addEventListener('click', openSyncDialog);
    document.getElementById('btnCloseSync').addEventListener('click', closeSyncDialog);
    syncDialog.addEventListener('click', (e) => {
      if (e.target === syncDialog) closeSyncDialog();
    });

    document.getElementById('btnPullSync').addEventListener('click', () => pullFromGitHub(ghConfig, false));

    document.getElementById('btnTestSync').addEventListener('click', async () => {
      const cfg = readSyncFormConfig();
      const box = document.getElementById('syncTestResult');
      box.classList.remove('hidden');
      if (!cfg) {
        box.innerHTML = '❌ <strong>GitHub 아이디, 저장소명, 토큰</strong>을 모두 입력해 주세요.';
        return;
      }
      box.textContent = '⏳ GitHub 비공개 저장소 연결을 확인하는 중...';
      const result = await pullFromGitHub(cfg, true);
      if (result.ok) {
        box.innerHTML = result.createdNew
          ? `✅ <strong>연결 성공!</strong> 저장소에 <code>${esc(cfg.path)}</code> 파일이 아직 없으므로, "설정 저장 &amp; 동기화"를 누르면 자동 생성됩니다.`
          : `✅ <strong>연결 성공!</strong> GitHub에서 쿠폰 <strong>${result.count}건</strong>을 확인했습니다.`;
      } else {
        box.innerHTML = `❌ <strong>연결 실패:</strong> ${esc(result.error)}`;
      }
    });

    document.getElementById('syncForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const cfg = readSyncFormConfig();
      if (!cfg) {
        showToast('아이디, 저장소명, 토큰을 모두 입력해 주세요');
        return;
      }
      ghConfig = cfg;
      localStorage.setItem(STORAGE_KEYS.GH_CONFIG, JSON.stringify(ghConfig));
      const pullRes = await pullFromGitHub(ghConfig, true);
      if (pullRes.ok && pullRes.createdNew) {
        await pushToGitHub('Initialize coupon data');
      }
      closeSyncDialog();
      showToast(pullRes.ok ? '☁️ GitHub 비공개 저장소 연결 완료!' : '설정은 저장됐지만 연결을 확인해 주세요');
    });

    document.getElementById('btnDisconnectGh').addEventListener('click', () => {
      if (!confirm('이 기기에서 GitHub 동기화 연결을 해제할까요? (로컬 데이터와 GitHub 파일은 유지됩니다)')) return;
      ghConfig = null;
      ghFileSha = null;
      localStorage.removeItem(STORAGE_KEYS.GH_CONFIG);
      setSyncIndicator('idle', '로컬 저장 (GitHub 미연결)');
      closeSyncDialog();
      showToast('GitHub 연결을 해제했습니다');
    });

    // JSON 백업 내보내기 / 가져오기
    document.getElementById('btnExportJson').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), coupons }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gs-coupons-${getTodayStr()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('💾 JSON 백업 파일을 다운로드했습니다');
    });

    document.getElementById('inputImportJson').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const imported = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.coupons) ? parsed.coupons : null);
        if (!imported) throw new Error('올바른 쿠폰 JSON 형식이 아닙니다');
        coupons = imported;
        saveLocalCoupons();
        render();
        showToast(`📂 쿠폰 ${coupons.length}건을 불러왔습니다`);
        if (ghConfig) pushToGitHub('Import coupons from JSON');
      } catch (err) {
        showToast(`가져오기 실패: ${err.message}`);
      } finally {
        e.target.value = '';
      }
    });
  }

  // 서비스 워커 등록 (PWA)
  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  // 초기화
  loadLocalState();
  bindGlobalEvents();
  render();
  registerServiceWorker();

  if (ghConfig) {
    pullFromGitHub(ghConfig, true);
  } else {
    setSyncIndicator('idle', '로컬 저장 (GitHub 미연결)');
  }
})();

/* eslint-disable @typescript-eslint/no-require-imports -- 독립 실행 Node 스크립트(CommonJS) */
// 실행: 데모 빌드를 띄운 뒤 BASE=http://localhost:3108 SHOTS=/tmp node scripts/e2e/admin-booking-ux.cjs (CI 미포함 수동 검증, 실패 시 종료 코드 1)
// R38~R42 예매 관리 UX E2E(검색·필터, 상세 상단·용어, 기술 정보 제거, 좌석 자동 선택). 실패는 종료 코드 1.
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:3108';
const D = BASE + '/admin/demo';
const results = []; const shots = [];
const ok = (n, pass, d = '') => { results.push({ n, pass: !!pass, d }); console.log((pass ? 'PASS ' : 'FAIL ') + n + (pass ? '' : ' — ' + d)); };
const shot = async (p, name, caption, full = false) => { const f = (process.env.SHOTS || '/tmp') + '/' + name + '.png'; await p.screenshot({ path: f, fullPage: full }); shots.push({ file: f, caption }); };
const ready = async (p) => { await p.waitForLoadState('networkidle'); await p.waitForTimeout(300); };
const count = async (p) => { await p.waitForFunction(() => /건/.test(document.querySelector('.adm-result-count')?.textContent ?? '')); return Number(((await p.locator('.adm-result-count').innerText()).match(/([\d,]+)건/) || [0, '-1'])[1].replace(/,/g, '')); };
const rows = (p) => p.locator('.adm-table tbody tr');
const listReady = async (p) => { await p.waitForSelector('.adm-table tbody tr, .adm-state'); await ready(p); };
async function openFirst(p, q) { await p.goto(D + '/orders?' + q); await listReady(p); if (!(await rows(p).count())) return false; await rows(p).first().click(); await p.waitForSelector('[data-testid=booking-facts]'); await ready(p); return true; }
const pressed = (p) => p.$$eval('.adm-vseat[data-seat-id][aria-pressed="true"]', (e) => e.map((x) => x.dataset.seatId));
const gridBox = (p) => p.evaluate(() => { const r = document.querySelector('.adm-venue-inner').getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}`; });
const validOf = async (p) => Number(((await p.locator('[data-testid=booking-facts]').innerText()).match(/유효 티켓\s*(\d+)\s*\//) || [0, -1])[1]);

(async () => {
  const b = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL } : {});
  for (const vp of [{ w: 1440, h: 900 }, { w: 1280, h: 800 }, { w: 390, h: 844 }]) {
    const ctx = await b.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: vp.w === 1440 ? 2 : vp.w === 390 ? 2 : 1, hasTouch: vp.w === 390 });
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    const T = (n) => `[${vp.w}] ${n}`;
    const big = vp.w === 1440; const mob = vp.w === 390;

    /* ── 검색 ── */
    await p.goto(D + '/orders'); await listReady(p);
    const all = await count(p);
    ok(T('검색 결과 건수 표시'), all > 0, String(all));
    if (big) await shot(p, 'ux-01-list', 'R42 예매 관리 — 통합 검색창·필터 버튼, 빠른 상태 탭(전체/예매 완료/처리 필요/취소 완료), 회차 선택, 검색 결과 건수');
    if (mob) await shot(p, 'ux-01m-list', 'R42 모바일(390) — 검색창·탭(가로 스크롤)·회차 선택');
    const name = (await p.locator('.adm-table tbody tr td.adm-card-title b').first().innerText()).trim();
    const phone = (await p.locator('.adm-table tbody tr td.adm-card-title .mono').first().innerText()).trim();
    const orderNo = (await p.locator('.adm-table tbody tr td[data-label=예매번호]').first().innerText()).trim();
    for (const [label, term] of [['이름', name], ['연락처 뒤 4자리', phone.replace(/\D/g, '').slice(-4)], ['예매번호', orderNo]]) {
      await p.fill('.adm-sfield-input', term); await p.press('.adm-sfield-input', 'Enter'); await ready(p);
      const n = await count(p);
      ok(T(`${label} 검색`), n >= 1 && (await rows(p).count()) >= 1 && !decodeURIComponent(p.url()).includes(term), `${n} ${p.url()}`);
    }
    await p.click('.adm-sfield-clear'); await ready(p);
    ok(T('검색어 지우기 → 전체'), (await p.inputValue('.adm-sfield-input')) === '' && (await count(p)) === all);
    await p.fill('.adm-sfield-input', '없는사람이름ZZ'); await p.press('.adm-sfield-input', 'Enter'); await ready(p);
    ok(T('결과 없음 상태 + 모든 조건 지우기'), (await p.locator('.adm-state').count()) === 1 && (await p.locator('.adm-state button', { hasText: '모든 조건 지우기' }).count()) === 1);
    await p.locator('.adm-state button', { hasText: '모든 조건 지우기' }).click(); await ready(p);
    ok(T('모든 조건 지우기 → 전체'), (await count(p)) === all);

    /* ── 빠른 탭 ── */
    const tabN = {};
    for (const t of ['예매 완료', '처리 필요', '취소 완료']) {
      await p.locator('.adm-qtab', { hasText: t }).click(); await ready(p);
      tabN[t] = await count(p);
      ok(T(`탭 ${t}`), (await p.locator('.adm-qtab[aria-current=true]').innerText()) === t && /tab=/.test(p.url()) && tabN[t] > 0, `${tabN[t]} ${p.url()}`);
      if (t === '처리 필요') {
        const badges = await p.$$eval('.adm-table tbody tr td[data-label=상태]', (tds) => tds.map((td) => td.textContent));
        ok(T('처리 필요에 정상 결제 대기·자동 확인 중만 있는 예매 없음'), badges.every((x) => !/^(결제 대기|결제 확인 중|결제 결과 확인 중)$/.test(x.trim())), badges.slice(0, 5).join('|'));
        if (big) await shot(p, 'ux-02-action-tab', 'R42 ‘처리 필요’ 탭 — 환불 요청·실패, 중복 결제, 결제 확인 지연, 금액 불일치 등(한 예매 한 줄)');
      }
    }
    ok(T('탭 합계 ≤ 전체'), tabN['예매 완료'] + tabN['처리 필요'] + tabN['취소 완료'] <= all, JSON.stringify(tabN));

    /* ── 회차 ── */
    await p.locator('.adm-qtab', { hasText: '전체' }).click(); await ready(p);
    await p.getByRole('combobox', { name: '공연 회차' }).click();
    await p.getByRole('option').nth(1).click();
    await p.waitForURL((url) => url.searchParams.has('sessionId'));
    ok(T('회차 선택'), /sessionId=/.test(p.url()) && (await count(p)) < all, p.url());

    /* ── 상세 필터 ── */
    await p.goto(D + '/orders?tab=canceled'); await listReady(p);
    await p.click('.adm-ftoggle'); await p.waitForSelector('.adm-fpanel');
    if (mob) {
      await p.waitForTimeout(400);
      const sheet = await p.evaluate(() => { const r = document.querySelector('.adm-fpanel').getBoundingClientRect(); const s = document.querySelector('.adm-fpanel-scrim').getBoundingClientRect(); return Math.abs(r.bottom - s.bottom) <= 2 && Math.abs(r.width - s.width) <= 2 && r.left === s.left; });
      ok(T('모바일 상세 필터 = 하단 시트'), sheet);
      await shot(p, 'ux-03m-filter', 'R42 모바일(390) — 상세 필터 하단 시트(세부 상태·특수 상태·예매 기간, 초기화·결과 보기)');
    } else {
      const pop = await p.evaluate(() => { const f = document.querySelector('.adm-fpanel').getBoundingClientRect(); const s = document.querySelector('.adm-sfield').getBoundingClientRect(); return f.top >= s.bottom && f.right <= s.right + 1; });
      ok(T('PC 상세 필터 = 검색창 아래 팝오버'), pop);
      if (big) await shot(p, 'ux-03-filter', 'R42 상세 필터 팝오버 — 세부 상태·특수 상태·예매 기간(탭과 맞지 않는 상태를 고르면 탭이 ‘전체’로)');
    }
    await p.getByRole('combobox', { name: '세부 예매 상태' }).click();
    await p.getByRole('option', { name: '환불 요청', exact: true }).click();
    await p.waitForURL((url) => url.searchParams.get('state') === 'REFUND_REQUESTED' && !url.searchParams.has('tab'));
    ok(T('탭과 맞지 않는 세부 상태 → 탭 전체로(이유 없는 빈 결과 방지)'), (await p.locator('.adm-qtab[aria-current=true]').innerText()) === '전체' && /state=REFUND_REQUESTED/.test(p.url()) && (await count(p)) > 0, p.url());
    await p.fill('.adm-fpanel input[aria-label="예매일 시작"]', '2026-01-01'); await ready(p);
    await p.locator('.adm-fpanel-foot button', { hasText: '결과 보기' }).click();
    ok(T('결과 보기 → 닫힘'), (await p.locator('.adm-fpanel').count()) === 0);
    ok(T('필터 버튼에 적용 조건 수'), (await p.locator('.adm-ftoggle-n').innerText()) === '2');
    ok(T('적용 조건 칩 표시'), (await p.locator('.adm-applied-chip').count()) === 2);
    await p.locator('.adm-applied-chip', { hasText: '상태' }).locator('button').click(); await ready(p);
    ok(T('칩 개별 제거'), !/state=/.test(p.url()) && /from=/.test(p.url()), p.url());
    await p.click('.adm-ftoggle'); await p.waitForSelector('.adm-fpanel');
    await p.keyboard.press('Escape');
    ok(T('Esc로 닫힘'), (await p.locator('.adm-fpanel').count()) === 0);
    await p.click('.adm-ftoggle'); await p.locator('.adm-fpanel-foot button', { hasText: '필터 초기화' }).click(); await ready(p);
    ok(T('필터 초기화'), !/from=|state=|flag=/.test(p.url()) && (await p.locator('.adm-ftoggle-n').count()) === 0, p.url());
    if ((await p.locator('.adm-fpanel').count())) await p.keyboard.press('Escape');
    ok(T('예매 관리 가로 넘침 없음'), await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));

    /* ── 복귀 복원 vs 대시보드 신규 진입 ── */
    await p.goto(D); await p.waitForSelector('.adm-metrics'); await ready(p);
    const task = p.locator('.adm-task[href*="state=REFUND_REQUESTED"]');
    const taskN = Number(((await task.innerText()).match(/(\d+)\s*$/) || (await task.innerText()).match(/(\d+)/))[1]);
    await p.goto(D + '/orders'); await listReady(p);
    await p.fill('.adm-sfield-input', name); await p.press('.adm-sfield-input', 'Enter'); await ready(p);
    await rows(p).first().click(); await p.waitForSelector('[data-testid=booking-facts]'); await ready(p);
    await p.locator('.adm-crumb a').click(); await listReady(p);
    ok(T('상세 → 목록 복귀: 검색어 복원'), (await p.inputValue('.adm-sfield-input')) === name);
    await rows(p).first().click(); await p.waitForSelector('[data-testid=booking-facts]'); await ready(p);
    await p.goBack(); await listReady(p);
    ok(T('브라우저 뒤로: 검색어 복원'), (await p.inputValue('.adm-sfield-input')) === name);
    await rows(p).first().click(); await p.waitForSelector('[data-testid=booking-facts]'); await ready(p);
    // 상세에서 대시보드로 갔다가 업무로 새로 진입
    if (mob) { await p.goto(D); } else { await p.locator('nav[aria-label="주요 메뉴"] a', { hasText: '대시보드' }).click(); }
    await p.waitForSelector('.adm-metrics'); await ready(p);
    await p.locator('.adm-task[href*="state=REFUND_REQUESTED"]').click(); await listReady(p);
    ok(T('대시보드 업무 신규 진입: 이전 검색어 제거'), (await p.inputValue('.adm-sfield-input')) === '', await p.inputValue('.adm-sfield-input'));
    ok(T('대시보드 업무 건수 = 목록 건수'), (await count(p)) === taskN, `${taskN} vs ${await count(p)}`);

    /* ── 예매 상세 ── */
    for (const [q, label] of [['tab=confirmed', '정상 예매'], ['state=PAYMENT_UNKNOWN', '결제 미확정'], ['flag=EXCESS_PAYMENT', '중복 결제'], ['state=PARTIAL_CANCELED', '부분 환불'], ['state=CANCELED', '전액 환불'], ['state=REFUND_FAILED', '환불 실패'], ['state=REFUND_PROCESSING', '환불 상태 확인 중']]) {
      if (!(await openFirst(p, q))) { ok(T(`${label}: 대상`), q === 'state=REFUND_FAILED', 'none'); continue; }
      const facts = await p.locator('[data-testid=booking-facts]').innerText();
      ok(T(`${label}: 예매 정보 | 결제 정보 두 묶음`), (await p.locator('.adm-facts-group').count()) === 2 && /예매 정보/.test(facts) && /결제 정보/.test(facts) && /₩/.test(facts), facts.replace(/\n/g, ' '));
      const main = await p.locator('#adm-main').innerText();
      ok(T(`${label}: 개발자 용어·내부 ID 없음`), !/PG|재조회|확인 후 종료|반환|기술 정보/.test(main) && !/[0-9a-f]{8}-[0-9a-f]{4}-/.test(main), (main.match(/.{0,20}(PG|재조회|확인 후 종료|반환|기술 정보).{0,20}/) || [''])[0]);
      if (q === 'state=PAYMENT_UNKNOWN') ok(T('결제 미확정: 결제 금액을 단정하지 않음'), /결제 금액\s*결제 확인 중/.test(facts), facts);
      if (q === 'state=PARTIAL_CANCELED') ok(T('부분 환불: 환불 완료 금액'), /환불 완료\s*₩/.test(facts), facts);
      if (q === 'state=REFUND_PROCESSING') {
        await p.locator('.adm-callout button', { hasText: '환불 상태 확인' }).first().click(); await p.waitForSelector('[role=dialog]');
        const dlg = await p.locator('[role=dialog]').innerText();
        ok(T('환불 상태 확인: 사유 입력 없음·재실행 아님 명시·위험 버튼 아님'), (await p.locator('[role=dialog] input.adm-input').count()) === 0 && /다시 실행하지 않습니다/.test(dlg) && (await p.locator('[role=dialog] .adm-btn-danger').count()) === 0, dlg.slice(0, 120));
        await p.locator('[role=dialog] footer .adm-btn-primary').click(); await p.waitForSelector('[role=dialog]', { state: 'detached' }); await ready(p);
        ok(T('환불 상태 확인 결과 반영'), /환불 완료\s*₩/.test(await p.locator('[data-testid=booking-facts]').innerText()));
      }
      if (q === 'state=REFUND_FAILED') {
        await p.locator('.adm-callout button', { hasText: '같은 건 다시 환불' }).first().click(); await p.waitForSelector('[role=dialog]');
        ok(T('실패 환불 재실행: 금전 거래 버튼(위험 색)·새 환불 아님 명시'), (await p.locator('[role=dialog] .adm-btn-danger').count()) === 1 && /새 환불을 만들지 않습니다/.test(await p.locator('[role=dialog]').innerText()));
        await p.locator('[role=dialog] [data-close]').click();
      }
      if (big && q === 'tab=confirmed') await shot(p, 'ux-04-detail', 'R39 예매 상세 상단 — 예매 정보 | 결제 정보 두 묶음(₩·고정폭 숫자), 개별 박스 제거');
      if (big && q === 'state=PARTIAL_CANCELED') await shot(p, 'ux-05-detail-partial', 'R39 부분 환불 — 주문 금액·결제 금액·환불 완료 구분');
      if (mob && q === 'state=PARTIAL_CANCELED') await shot(p, 'ux-05m-detail', 'R39 모바일(390) — 두 묶음이 위아래로 재배치', true);
    }

    /* ── GPT 1: 펼친 결제 상세가 상태 확인 후 갱신 ── */
    if (await openFirst(p, 'flag=PAYMENT_UNKNOWN_PROLONGED')) {
      await p.locator('#payments button', { hasText: '자세히' }).first().click(); await p.waitForSelector('.adm-pay-extra li, .adm-pay-extra .muted');
      const before = await p.locator('.adm-pay-extra').innerText();
      await p.locator('#cases button', { hasText: '결제 상태 다시 확인' }).first().click(); await p.waitForSelector('[role=dialog]');
      ok(T('결제 상태 다시 확인: 조회만 한다고 명시'), /조회만 하며 결제나 취소를 실행하지 않습니다/.test(await p.locator('[role=dialog]').innerText()));
      await p.fill('[role=dialog] input.adm-input', '상세에서 결제 상태 확인'); await p.locator('[role=dialog] footer .adm-btn-primary').click(); await p.waitForSelector('[role=dialog]', { state: 'detached' }); await ready(p); await p.waitForTimeout(500);
      const after = await p.locator('.adm-pay-extra').innerText();
      ok(T('펼친 결제 상세·이력이 최신으로 갱신'), after !== before && /→ 승인/.test(after), after.slice(0, 160));
      if (big) await shot(p, 'ux-06-requery', 'R38 ‘결제 상태 다시 확인’ 후 펼친 결제 상세·상태 이력이 최신으로 갱신', true);
    }

    /* ── R41 예매 상세 → 좌석 자동 선택 ── */
    const seatCase = async (q, label, expectZero = false) => {
      if (!(await openFirst(p, q))) { ok(T(`${label}: 대상`), false, q); return; }
      const valid = await validOf(p); const url = p.url();
      await p.locator('a', { hasText: '배치도에서 보기' }).click(); await p.waitForSelector('[data-venue-grid]'); await ready(p); await p.waitForTimeout(500);
      const sel = await pressed(p);
      ok(T(`${label}: 유효 좌석 ${valid}석 자동 선택`), sel.length === valid && /order=/.test(p.url()), `${sel.length} vs ${valid}`);
      if (expectZero) ok(T(`${label}: 유효 좌석 없음 안내`), /유효한 좌석이 없습니다/.test(await p.locator('.adm-from-booking').innerText()));
      else {
        ok(T(`${label}: 선택 패널 표시`), (await p.locator('.adm-seat-panel h2').count()) > 0 && (await p.locator('.adm-seat-panel').isVisible()));
        if (big && label === '다중 좌석') await shot(p, 'ux-07-seat-autoselect', 'R41 예매 상세 → 배치도에서 보기: 회차·유효 좌석 자동 선택, 오른쪽 선택 패널, ‘← 예매 상세로’');
        if (mob && label === '다중 좌석') await shot(p, 'ux-07m-seat-autoselect', 'R41 모바일(390) — 자동 선택 후 하단 시트');
      }
      return url;
    };
    await seatCase('tab=confirmed', '다중 좌석');
    // 선택 해제 → 다시 선택되지 않음, 배치도 크기 불변
    const g0 = await gridBox(p);
    const clr = p.locator('.adm-seat-panel button', { hasText: /선택 해제|모두 해제|닫기/ }).first();
    if (await clr.count()) { await clr.click(); await p.waitForTimeout(800); }
    ok(T('선택 해제 후 재선택·상세 잔존 없음'), (await pressed(p)).length === 0, String((await pressed(p)).length));
    ok(T('자동 선택·해제 전후 배치도 크기 불변'), (await gridBox(p)) === g0, `${g0} → ${await gridBox(p)}`);
    await p.locator('.adm-vseat[data-seat-id][data-view="AVAILABLE"]').first().click(); await p.waitForTimeout(300);
    ok(T('재선택 가능'), (await pressed(p)).length === 1);
    await p.locator('.adm-from-booking a', { hasText: '예매 상세로' }).click(); await p.waitForSelector('[data-testid=booking-facts]');
    ok(T('← 예매 상세로 복귀'), /\/orders\/[0-9a-f-]{36}/.test(p.url()), p.url());
    await seatCase('state=PARTIAL_CANCELED', '부분 환불');
    await seatCase('flag=SEAT_CHANGED', '좌석 이동 후');
    await seatCase('state=CANCELED', '전체 취소', true);
    // 단일 좌석 예매: 목록에서 좌석 1개인 행을 찾아 확인
    await p.goto(D + '/orders?tab=confirmed'); await listReady(p);
    const single = p.locator('.adm-table tbody tr').filter({ has: p.locator('td[data-label="회차 · 좌석"] .muted', { hasText: /^[^,]+$/ }) });
    if (await single.count()) {
      await single.first().click(); await p.waitForSelector('[data-testid=booking-facts]'); await ready(p);
      const v = await validOf(p);
      await p.locator('a', { hasText: '배치도에서 보기' }).click(); await p.waitForSelector('[data-venue-grid]'); await ready(p); await p.waitForTimeout(500);
      ok(T('단일 좌석 예매 자동 선택'), (await pressed(p)).length === v && v === 1, `${v}`);
    } else ok(T('단일 좌석 예매 존재'), false);
    // 회차 불일치 주소 → 임의 선택 없음
    const sid = new URL(p.url()).searchParams.get('session');
    await p.goto(D + `/seats?session=${sid}&order=00000000-0000-4000-8000-000000000000`); await p.waitForSelector('[data-venue-grid]'); await ready(p); await p.waitForTimeout(400);
    ok(T('없는 예매 주소 → 선택 없음'), (await pressed(p)).length === 0);

    ok(T('콘솔 오류 없음'), errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }
  await b.close();
  require('fs').writeFileSync((process.env.SHOTS || '/tmp') + '/ux.json', JSON.stringify(shots));
  const f = results.filter((r) => !r.pass).length;
  console.log(`${results.length - f}/${results.length} passed`);
  process.exit(f ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

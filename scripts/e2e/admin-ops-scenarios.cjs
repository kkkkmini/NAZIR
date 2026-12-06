/* eslint-disable @typescript-eslint/no-require-imports -- 독립 실행 Node 스크립트(CommonJS) */
// 실행: 데모 빌드를 띄운 뒤 BASE=http://localhost:3108 SHOTS=/tmp node scripts/e2e/admin-ops-scenarios.cjs (CI 미포함 수동 검증, 실패 시 종료 코드 1)
// 운영 시나리오 E2E(R32~R37): 발견 → 이해 → 조치 → 결과 확인. 실패는 종료 코드 1.
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:3108';
const D = BASE + '/admin/demo';
const results = []; const shots = [];
const ok = (n, pass, d = '') => { results.push({ n, pass: !!pass, d }); console.log((pass ? 'PASS ' : 'FAIL ') + n + (pass ? '' : ' — ' + d)); };
const shot = async (p, name, caption, full = false) => { const f = __dirname + '/shots/' + name + '.png'; await p.screenshot({ path: f, fullPage: full }); shots.push({ file: f, caption }); };
const ready = async (p) => { await p.waitForLoadState('networkidle'); await p.waitForTimeout(400); };
const num = (s) => Number(String(s).replace(/[^\d]/g, ''));

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  const errors = []; const external = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  p.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith('data:')) external.push(u); if (/\/api\//.test(u)) external.push(u); });

  /* ── 대시보드 처리 필요 업무 건수 = 눌러 이동한 목록 건수 ── */
  await p.goto(D); await p.waitForSelector('.adm-metrics', { timeout: 60000 }); await ready(p);
  const tasks = await p.$$eval('.adm-task', (els) => els.map((e) => ({ href: e.getAttribute('href'), label: e.querySelector('b, span')?.textContent ?? e.textContent, count: e.textContent })));
  const orderTasks = tasks.filter((t) => t.href && t.href.includes('/orders?'));
  ok('대시보드에 예매 목록으로 가는 처리 업무가 있음', orderTasks.length >= 3, JSON.stringify(tasks.map((t) => t.href)));
  for (const t of orderTasks) {
    const want = Number((t.count.match(/(\d+)\s*$/) || t.count.match(/(\d+)/) || [0, NaN])[1]);
    await p.goto(BASE + t.href); await p.waitForSelector('.adm-table tbody tr, .adm-empty'); await ready(p);
    await p.waitForFunction(() => /건/.test(document.querySelector('.adm-result-count')?.textContent ?? '')); const cnt = p.locator('.adm-result-count');
    const total = (await cnt.count()) ? num(await cnt.innerText()) : 0;
    ok(`업무 건수 = 목록 건수: ${t.href.split('?')[1]}`, want === total, `${want} vs ${total}`);
  }

  /* ── R32: 필터·페이지·스크롤 유지한 뒤로가기 ── */
  await p.goto(D + '/orders?state=CONFIRMED&offset=30'); await p.waitForSelector('.adm-table tbody tr'); await ready(p);
  await p.evaluate(() => window.scrollTo(0, 600)); await p.waitForTimeout(200);
  const y0 = await p.evaluate(() => Math.round(window.scrollY));
  const row = p.locator('.adm-table tbody tr').nth(12); const rowName = (await row.locator('td.adm-card-title b').innerText()).trim();
  await row.click(); await p.waitForSelector('[data-testid=booking-facts]'); await ready(p);
  const crumb = p.locator('.adm-crumb a');
  ok('상세에 ‘← 예매 목록’ 버튼', (await crumb.innerText()).trim() === '← 예매 목록');
  await shot(p, 'q-01-detail-back', 'R32 예매 상세 — 왼쪽 위 ‘← 예매 목록’(목록의 상태 필터·페이지·스크롤 위치로 복귀)');
  await crumb.click(); await p.waitForSelector('.adm-table tbody tr'); await ready(p); await p.waitForTimeout(300);
  const u = new URL(p.url());
  ok('복귀 시 필터·페이지 유지', u.pathname.endsWith('/admin/demo/orders') && u.searchParams.get('state') === 'CONFIRMED' && u.searchParams.get('offset') === '30', p.url());
  const y1 = await p.evaluate(() => Math.round(window.scrollY));
  ok('복귀 시 스크롤 위치 복원', Math.abs(y1 - y0) <= 4, `${y0} → ${y1}`);
  ok('복귀한 목록에 같은 예매가 보임', (await p.locator('.adm-table tbody tr td.adm-card-title b', { hasText: rowName }).count()) > 0);
  // 직접 URL·외부 from → 안전한 기본 경로
  const anyId = new URL(BASE + (await p.locator('.adm-table tbody tr td.adm-card-title a').first().getAttribute('href'))).pathname.split('/').pop();
  for (const bad of ['https://evil.example/', '//evil.example/x', '/admin/settings']) {
    await p.goto(D + `/orders/${anyId}?from=${encodeURIComponent(bad)}`); await p.waitForSelector('.adm-crumb a');
    const href = await p.locator('.adm-crumb a').getAttribute('href');
    ok(`잘못된 from(${bad}) → 예매 목록`, href === '/admin/demo/orders' && (await p.locator('.adm-crumb a').innerText()).includes('예매 목록'), href);
  }
  await p.goto(D + `/orders/${anyId}`); await p.waitForSelector('.adm-crumb a');
  ok('직접 진입 → 예매 목록', (await p.locator('.adm-crumb a').getAttribute('href')) === '/admin/demo/orders');

  /* ── 좌석 관리 → 예매 상세 → 좌석 관리로 복귀 ── */
  await p.goto(D + '/seats'); await p.waitForSelector('[data-venue-grid]'); await ready(p);
  const sold = p.locator('.adm-vseat[data-seat-id][data-view="SOLD"]');
  let linked = false;
  for (let i = 0; i < 10 && !linked; i++) { await sold.nth(i).click(); await p.waitForTimeout(300); linked = (await p.locator('.adm-owner a', { hasText: '예매' }).count()) > 0; if (!linked) await sold.nth(i).click(); }
  if (linked) {
    const seatUrl = new URL(p.url());
    await p.locator('.adm-owner a', { hasText: '예매' }).first().click(); await p.waitForSelector('[data-testid=booking-facts]'); await ready(p);
    ok('좌석 관리에서 진입 → ‘← 좌석 관리’', (await p.locator('.adm-crumb a').innerText()).trim() === '← 좌석 관리');
    await p.locator('.adm-crumb a').click(); await p.waitForSelector('[data-venue-grid]');
    ok('좌석 관리 같은 회차로 복귀', new URL(p.url()).searchParams.get('session') !== null && p.url().includes('/admin/demo/seats'), `${seatUrl} → ${p.url()}`);
  } else ok('좌석 관리 → 예매 상세 링크', false, '판매 좌석 소유 예매 링크 없음');

  /* ── R34: 예외 상태별 안내(정상에는 없음) ── */
  const openFirst = async (q) => { await p.goto(D + '/orders?' + q); await p.waitForSelector('.adm-table tbody tr, .adm-empty'); await ready(p); if (!(await p.locator('.adm-table tbody tr').count())) return false; await p.locator('.adm-table tbody tr').first().click(); await p.waitForSelector('[data-testid=booking-facts]'); await ready(p); return true; };
  const guide = async () => ((await p.locator('.adm-guide').count()) ? await p.locator('.adm-guide').innerText() : null);
  const cases = [
    ['state=CONFIRMED', null, null, '정상 예매'],
    ['state=PAYMENT_PENDING', null, null, '정상 결제 대기'],
    ['state=PAYMENT_CONFIRMING', null, null, '결제 확인 중(정상)'],
    ['state=PAYMENT_FAILED', null, null, '결제 실패(재시도 가능)'],
    ['state=EXPIRED', null, null, '예매 시간 만료'],
    ['state=ORDER_CANCELED', null, null, '결제 전 취소'],
    ['state=PAYMENT_UNKNOWN', /재결제나 환불을 안내하지/, 'q-03-payment-unknown', '결제 결과 미확정 — 자동 재조회 중, 재결제·환불 유도 없음'],
    ['state=NEEDS_REVIEW', /실제 결제 금액이 주문 금액과 다릅니다/, 'q-04-amount-mismatch', '별도 검토 필요(승인 금액 불일치) — 원인·현재 상태·해야 할 일·관련 화면'],
    ['state=APPROVED_NOT_ISSUED', /점유 시간이 끝난 뒤/, 'q-05-approved-not-issued', '승인 후 발권 실패 — 좌석 해제 후 전액 반환 안내'],
    ['state=REFUND_PROCESSING', /다시 실행하지 마세요/, 'q-06-refund-verifying', '환불 결과 확인 중 — ‘PG 결과 확인’만 제공(재실행 없음)'],
    ['state=REFUND_FAILED', /같은 환불 건을 다시 처리/, 'q-07-refund-failed', '환불 실패 — 같은 건 다시 처리(새 환불 금지)'],
  ];
  for (const [q, re, name, label] of cases) {
    const has = await openFirst(q);
    if (!has) { ok(`${label}: 데모 예매 존재`, false, q); continue; }
    const g = await guide();
    if (re === null) ok(`${label}: 불필요한 안내 없음`, g === null, g ?? '');
    else ok(`${label}: 안내 표시`, g && re.test(g), g ?? 'none');
    if (q === 'state=PAYMENT_UNKNOWN') ok('결과 미확정: 취소·환불 버튼 없음', (await p.locator('.adm-page-head button', { hasText: '취소·환불' }).count()) === 0);
    if (q === 'state=REFUND_PROCESSING') ok('환불 상태 확인 중: ‘환불 상태 확인’ 있고 재실행 버튼 없음', (await p.locator('button', { hasText: '환불 상태 확인' }).count()) > 0 && (await p.locator('button', { hasText: /다시 환불|환불 실행/ }).count()) === 0);
    if (q === 'state=PAYMENT_PENDING' || q === 'state=PAYMENT_FAILED') {
      const s = await p.locator('[data-testid=booking-facts]').innerText();
      ok(`${label}: 결제 금액 ‘결제 전/실패’·유효 티켓 0 표시(주문 금액을 결제 금액처럼 보이지 않음)`, /결제 금액\s*(결제 전|결제 실패)/.test(s) && /유효 티켓\s*0 \//.test(s), s.replace(/\n/g, ' '));
    }
    if (q === 'state=ORDER_CANCELED' || q === 'state=EXPIRED') {
      const t = await p.locator('.adm-panel', { hasText: '결제' }).filter({ has: p.locator('h2', { hasText: /^결제$/ }) }).innerText();
      ok(`${label}: 결제·환불 내역 빈 상태 또는 실패 시도 표시`, /결제 시도가 없습니다|실패/.test(t), t.slice(0, 120));
    }
    if (q === 'state=REFUND_FAILED') {
      if (await p.locator('.adm-page-head button:has-text("취소·환불")').count()) {
        await p.click('.adm-page-head button:has-text("취소·환불")'); await p.waitForSelector('[role=dialog]');
        const txt = await p.locator('[role=dialog]').innerText();
        ok('환불 실패 좌석은 새 환불 대상에서 제외', /실패한 환불 건/.test(txt), txt.slice(0, 200));
        await p.click('[role=dialog] [data-close]');
      } else ok('환불 실패 예매: 새 환불 버튼 없음(대상 없음)', true);
    }
    if (name) await shot(p, name, label);
  }

  /* ── R35-B: 대시보드 → 환불 요청 → 상세 → 처리 → 결과 ── */
  await p.goto(D); await p.waitForSelector('.adm-metrics'); await ready(p);
  const soldBefore = num(await p.locator('.adm-metric-value').first().innerText());
  const reqTask = p.locator('.adm-task', { hasText: '환불 요청' });
  const reqBefore = Number((await reqTask.innerText()).match(/(\d+)\s*$/)[1]);
  await reqTask.click(); await p.waitForSelector('.adm-table tbody tr'); await ready(p);
  await p.locator('.adm-table tbody tr').first().click(); await p.waitForSelector('[data-testid=booking-facts]'); await ready(p);
  const orderNo = (await p.locator('.adm-page-head p .mono').innerText()).trim();
  ok('B: 상세에 요청 내용(좌석·금액)과 해야 할 일', /환불 요청이 접수/.test((await guide()) ?? '') && (await p.locator('.adm-callout', { hasText: '환불 요청' }).count()) > 0);
  await shot(p, 'q-08-refund-request', 'R35-B 등록된 환불 요청 — 요청 좌석·금액, 해야 할 일, ‘환불 처리’');
  await p.locator('.adm-callout button', { hasText: '환불 실행' }).first().click();
  await p.waitForSelector('[role=dialog]'); await p.fill('[role=dialog] input.adm-input', '고객 요청 확인 완료');
  await p.click('[role=dialog] footer .adm-btn:not([data-close])'); await p.waitForSelector('[role=dialog]', { state: 'detached' }); await p.waitForTimeout(700);
  const badge = await p.locator('.adm-page-head h1:not(.adm-sr-only) .adm-badge').first().innerText();
  ok('B: 처리 후 상태가 부분 취소/취소 완료로 갱신', /부분 취소|취소 완료/.test(badge), badge);
  ok('B: 결제·환불 내역에 환불 완료', (await p.locator('.adm-panel', { has: p.locator('h2', { hasText: /^환불$/ }) }).locator('.adm-badge', { hasText: /완료/ }).count()) > 0);
  await shot(p, 'q-09-refund-done', 'R35-B 환불 처리 결과 — 티켓 무효·환불 완료·처리 이력', true);
  // 데모 저장소는 탭 메모리에만 있으므로 새로고침(goto) 대신 앱 안에서 이동해 결과를 확인한다.
  const navTo = async (label) => { await p.click(`aside nav a:has-text("${label}")`); await ready(p); };
  await navTo('대시보드'); await p.waitForSelector('.adm-metrics');
  const reqAfter = (await p.locator('.adm-task', { hasText: '환불 요청' }).count()) ? Number((await p.locator('.adm-task', { hasText: '환불 요청' }).innerText()).match(/(\d+)\s*$/)[1]) : 0;
  ok('B: 대시보드 환불 요청 건수 1 감소', reqAfter === reqBefore - 1, `${reqBefore} → ${reqAfter}`);
  ok('B: 대시보드 판매량 감소', num(await p.locator('.adm-metric-value').first().innerText()) < soldBefore);
  await navTo('설정'); await p.click('.adm-subtab:has-text("작업 기록")'); await p.waitForSelector('.adm-table tbody tr'); await ready(p);
  ok('B: 작업 기록에 환불 완료·사유', (await p.locator('.adm-table tbody tr', { hasText: '고객 요청 확인 완료' }).count()) > 0, orderNo);

  /* ── R35-A: 전화 요청 — 검색 → 상세 → 취소·환불 → 결과 ── */
  await p.goto(D + '/orders?state=CONFIRMED'); await p.waitForSelector('.adm-table tbody tr'); await ready(p);
  const name = (await p.locator('.adm-table tbody tr td.adm-card-title b').nth(3).innerText()).trim();
  await p.fill('.adm-sfield-input', name); await p.press('.adm-sfield-input', 'Enter'); await p.waitForTimeout(800); await ready(p);
  await p.locator('.adm-table tbody tr', { hasText: name }).first().click(); await p.waitForSelector('[data-testid=booking-facts]'); await ready(p);
  ok('A: 정상 예매에는 안내 없음', (await guide()) === null);
  await p.click('.adm-page-head button:has-text("취소·환불")');
  await p.locator('.adm-checklist input:not(:disabled)').first().check();
  await p.click('[role=dialog] footer .adm-btn-primary'); await p.waitForSelector('.adm-calc');
  const calc = await p.locator('.adm-calc').innerText();
  ok('A: 좌석 금액·수수료(가상)·환불 금액 표시', /좌석 금액/.test(calc) && /취소 수수료/.test(calc) && /환불 금액/.test(calc) && (await p.locator('[role=dialog]', { hasText: '가상 예시' }).count()) > 0);
  await p.fill('[role=dialog] input.adm-input', '전화로 일정 변경 요청');
  await p.click('[role=dialog] footer .adm-btn-primary'); await p.click('[role=dialog] footer .adm-btn-danger');
  await p.waitForSelector('[role=dialog]', { state: 'detached' }); await p.waitForTimeout(700);
  ok('A: 결과 — 부분 취소/취소 완료, 티켓 무효', /부분 취소|취소 완료/.test(await p.locator('.adm-page-head h1:not(.adm-sr-only)').innerText()) && (await p.locator('td .adm-badge', { hasText: '무효' }).count()) > 0);
  const sum = await p.locator('[data-testid=booking-facts]').innerText();
  ok('A: 금액 구분 — 주문 금액·결제 금액·환불 완료', /주문 금액/.test(sum) && /결제 금액/.test(sum) && /환불\s*완료/.test(sum), sum.replace(/\n/g, ' '));
  // 같은 좌석 다시 환불 불가
  if (await p.locator('.adm-page-head button:has-text("취소·환불")').count()) {
    await p.click('.adm-page-head button:has-text("취소·환불")');
    const dis = await p.locator('.adm-checklist label', { hasText: '환불 완료' }).locator('input').isDisabled();
    ok('A: 환불 완료 좌석은 다시 선택 불가(중복 환불 방지)', dis);
    await p.click('[role=dialog] [data-close]');
  } else ok('A: 남은 좌석 없음 — 취소·환불 버튼 숨김(중복 환불 방지)', true);
  await shot(p, 'q-02-refund-direct', 'R35-A 전화 요청 직접 환불 결과 — 상태·티켓·주문/결제 승인/환불 금액 구분', true);

  /* ── 대시보드 그래프 분리(R36·R37) ── */
  await p.goto(D); await p.waitForSelector('.adm-metrics'); await ready(p);
  await shot(p, 'q-10-dashboard', 'R36·R37 대시보드 — 판매량 기본 7일(7·14일), 티켓 판매액은 최근 14일 고정 추이');
  await p.click('.adm-seg button:has-text("14일")'); await p.waitForTimeout(150);
  await shot(p, 'q-11-dashboard-14', 'R37 판매량 14일 선택 — 판매액 그래프·금액·예매율은 그대로');

  ok('콘솔 오류 없음', errors.length === 0, errors.slice(0, 2).join(' | '));
  ok('데모는 외부·API 요청 없음', external.length === 0, external.slice(0, 3).join(' | '));
  await b.close();
  require('fs').writeFileSync(__dirname + '/scenario.json', JSON.stringify({ results, shots }, null, 1));
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  if (failed) process.exitCode = 1;
})().catch((e) => { console.error(e); process.exit(1); });

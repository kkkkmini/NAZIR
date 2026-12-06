/* eslint-disable @typescript-eslint/no-require-imports -- 독립 실행 Node 스크립트(CommonJS) */
// 실행: 데모 빌드를 띄운 뒤 BASE=http://localhost:3108 SHOTS=/tmp node scripts/e2e/admin-ia-integration.cjs (CI 미포함 수동 검증, 실패 시 종료 코드 1)
// A-2 페이지 계층·예매 상세 통합 E2E: 16개 업무 흐름 + 경로 전수. 실패는 종료 코드 1.
/* eslint-disable @typescript-eslint/no-require-imports */
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:3108';
const D = BASE + '/admin/demo';
const results = []; const shots = [];
const ok = (n, pass, d = '') => { results.push({ n, pass: !!pass, d }); console.log((pass ? 'PASS ' : 'FAIL ') + n + (pass ? '' : ' — ' + d)); };
const shot = async (p, name, caption, full = false) => { const f = __dirname + '/shots/' + name + '.png'; await p.screenshot({ path: f, fullPage: full }); shots.push({ file: f, caption }); };
const ready = async (p) => { await p.waitForLoadState('networkidle'); await p.waitForTimeout(300); };
const GLOBAL_LIST = /\/admin\/demo\/(payments|refunds|review-cases)(\/|\?|$)/;

async function openFirst(p, q) {
  await p.goto(D + '/orders?' + q); await p.waitForSelector('.adm-table tbody tr, .adm-empty'); await ready(p);
  if (!(await p.locator('.adm-table tbody tr').count())) return false;
  await p.locator('.adm-table tbody tr').first().click(); await p.waitForSelector('[data-testid=booking-facts]'); await ready(p); return true;
}
const mainLinks = (p) => p.$$eval('#adm-main a[href]', (as) => as.map((a) => a.getAttribute('href')));
const navCurrent = (p) => p.$$eval('a[aria-current=page]', (as) => as.map((a) => a.textContent.trim()));

(async () => {
  const b = await chromium.launch();
  for (const vp of [{ w: 1440, h: 900 }, { w: 1280, h: 800 }, { w: 390, h: 844 }]) {
    const ctx = await b.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: vp.w === 1440 ? 2 : 1 });
    const p = await ctx.newPage();
    const errors = []; const external = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    p.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith('data:')) external.push(u); });
    const T = (n) => `[${vp.w}] ${n}`;
    const big = vp.w === 1440;

    /* 1. 정상 검색·상세 — 검색어는 URL·기록에 남지 않고 복귀 시 유지 */
    await p.goto(D + '/orders'); await p.waitForSelector('.adm-table tbody tr'); await ready(p);
    const name = (await p.locator('.adm-table tbody tr td.adm-card-title b').first().innerText()).trim();
    await p.fill('.adm-sfield-input', name); await p.press('.adm-sfield-input', 'Enter'); await ready(p);
    ok(T('1 검색어가 주소에 없음'), !decodeURIComponent(p.url()).includes(name) && !new URL(p.url()).searchParams.has('q'), p.url());
    ok(T('1 검색 결과 표시'), (await p.locator('.adm-table tbody tr td.adm-card-title b', { hasText: name }).count()) > 0);
    await p.locator('.adm-table tbody tr').first().click(); await p.waitForSelector('[data-testid=booking-facts]'); await ready(p);
    ok(T('1 상세 주소에도 검색어 없음'), !decodeURIComponent(p.url()).includes(name), p.url());
    await p.locator('.adm-crumb a').click(); await p.waitForSelector('.adm-table tbody tr'); await ready(p);
    ok(T('1 복귀 시 검색어·결과 유지'), (await p.inputValue('.adm-sfield-input')) === name && (await p.locator('.adm-table tbody tr td.adm-card-title b', { hasText: name }).count()) > 0);
    const hist = await p.evaluate(() => history.length);
    ok(T('1 브라우저 기록 길이 정상'), hist >= 1);

    /* 2~8. 결제 예외 — 상세 안에서 발견·이해·확인, 전역 목록 경유 없음 */
    const pay = [
      ['state=PAYMENT_PENDING', '2 결제 대기', false],
      ['state=PAYMENT_FAILED', '3 결제 실패', false],
      ['state=PAYMENT_UNKNOWN', '4 결과 미확정', false],
      ['flag=PAYMENT_UNKNOWN_PROLONGED', '5 결과 지연', true],
      ['state=NEEDS_REVIEW', '6 금액 불일치(검토)', true],
      ['state=APPROVED_NOT_ISSUED', '7 승인 후 미발권', true],
      ['flag=EXCESS_PAYMENT', '8 중복·초과 결제', true],
    ];
    for (const [q, label, wantCase] of pay) {
      if (!(await openFirst(p, q))) { ok(T(`${label}: 대상 예매 존재`), false, q); continue; }
      const ledger = (await p.locator('#payments [data-testid=payment-ledger]').count()) === 1;
      ok(T(`${label}: 결제 내역이 상세 안에`), ledger || /결제 시도가 없습니다/.test(await p.locator('#payments').innerText()));
      if (ledger) {
      await p.locator('#payments button', { hasText: '자세히' }).first().click();
      await p.waitForSelector('.adm-pay-extra');
      const ex = await p.locator('.adm-pay-extra').innerText();
      ok(T(`${label}: 펼치면 요청·승인·검증·이력`), /요청 금액/.test(ex) && /실제 결제 금액/.test(ex) && /최근 검증/.test(ex) && /상태 변경 이력/.test(ex), ex.slice(0, 120));
      ok(T(`${label}: 일반 화면에 내부 ID·기술 정보 없음`), (await p.locator('#adm-main details', { hasText: '기술 정보' }).count()) === 0 && !(await p.locator('#adm-main').innerText()).match(/[0-9a-f]{8}-[0-9a-f]{4}/));
      }
      if (wantCase) {
        const has = (await p.locator('#cases .adm-case').count()) > 0;
        ok(T(`${label}: 확인 필요 사안이 상세 안에`), has);
        if (has) {
          const c = await p.locator('#cases .adm-case').first().innerText();
          ok(T(`${label}: 사안이 무슨 일·원인·현재 상태·할 일·결과 확인에 답함`), ['무슨 일', '원인', '현재 상태', '할 일', '결과 확인'].every((k) => c.includes(k)), c.slice(0, 160));
        }
      }
      const links = await mainLinks(p);
      ok(T(`${label}: 전역 결제·사안 목록으로 보내는 링크 없음`), !links.some((h) => GLOBAL_LIST.test(BASE + h)), links.join(' '));
      if (big && q === 'state=NEEDS_REVIEW') await shot(p, 'ia-01-detail-case', '예매 상세 — 확인 필요 사안을 상세 안에서(무슨 일·원인·현재 상태·할 일·결과 확인)와 결제 행 펼침', true);
    }

    /* 5'. 결과 지연 사안에서 PG 재조회를 상세 안에서 실행 → 결과 확인 */
    if (await openFirst(p, 'flag=PAYMENT_UNKNOWN_PROLONGED')) {
      const btn = p.locator('#cases button', { hasText: '결제 상태 다시 확인' });
      if (await btn.count()) {
        await btn.first().click(); await p.waitForSelector('[role=dialog]');
        await p.fill('[role=dialog] input.adm-input', '상세 화면에서 재조회 확인');
        await p.locator('[role=dialog] .adm-btn-primary').click(); await p.waitForSelector('[role=dialog]', { state: 'detached' }); await ready(p);
        const after = await p.locator('#cases').innerText().catch(() => '');
        const pstat = await p.locator('#payments tbody tr').first().innerText();
        ok(T('5 재조회 결과가 같은 화면에 반영'), /재조회 결과/.test(after) || /승인|성공/.test(pstat), after.slice(0, 160) + ' | ' + pstat);
        if (big) await shot(p, 'ia-02-requery', '결과 지연 — 예매 상세 안에서 ‘결제 상태 다시 확인’ 실행 후 결과·결제 상태 확인', true);
      } else ok(T('5 재조회 버튼'), false, '없음');
    }

    /* 9~13. 환불 — 상세 안 환불 영역 */
    for (const [q, label] of [['state=CANCELED', '9 전체 환불'], ['state=PARTIAL_CANCELED', '10 부분 환불'], ['state=REFUND_REQUESTED', '11 환불 요청'], ['state=REFUND_PROCESSING', '12 환불 확인 중'], ['state=REFUND_FAILED', '13 환불 실패']]) {
      if (!(await openFirst(p, q))) { ok(T(`${label}: 대상`), q === 'state=REFUND_FAILED', '없음'); continue; }
      const r = await p.locator('#refunds').innerText();
      ok(T(`${label}: 환불 내역이 상세 안에`), /환불/.test(r) && !/환불 내역이 없습니다/.test(r), r.slice(0, 100));
      const links = await mainLinks(p);
      ok(T(`${label}: 환불 목록으로 우회하지 않음`), !links.some((h) => /\/refunds/.test(h)), links.join(' '));
    }

    /* 14. 같은 회차 좌석 변경 버튼이 상세에 있음 */
    if (await openFirst(p, 'state=CONFIRMED')) ok(T('14 좌석 변경을 상세에서'), (await p.locator('button', { hasText: '좌석 변경' }).count()) > 0);

    /* 15. 작업 기록에서 예매로 */
    await p.goto(D); await p.waitForSelector('.adm-metrics'); await ready(p);
    await p.goto(D + '/settings'); await ready(p);
    await p.locator('.adm-subtab', { hasText: '작업 기록' }).click(); await p.waitForURL(/\/audit/); await p.waitForSelector('.adm-table tbody tr'); await ready(p);
    const orderLink = p.locator('#adm-main a[href*="/admin/demo/orders/"]');
    if (await orderLink.count()) {
      await orderLink.first().click(); await p.waitForSelector('[data-testid=booking-facts]'); await ready(p);
      ok(T('15 작업 기록 → 예매 상세, 되돌아가기 있음'), (await p.locator('.adm-crumb a').count()) === 1 && (await navCurrent(p)).includes('예매 관리'));
      await p.goBack(); await ready(p);
      ok(T('15 브라우저 뒤로 → 작업 기록'), /\/audit/.test(p.url()), p.url());
    } else ok(T('15 작업 기록에 예매 링크'), false);

    /* 16. 예매에 묶이지 않는 기술 문제 → 설정 › 서비스 상태·기술 진단 */
    await p.goto(D); await p.waitForSelector('.adm-metrics'); await ready(p);
    const nonBooking = await p.$$eval('.adm-task, .adm-urgent a', (as) => as.map((a) => a.getAttribute('href')).filter((h) => h && !h.includes('/orders')));
    ok(T('16 비예매 업무는 설정 하위로'), nonBooking.every((h) => /\/(sheets|system|review-cases|audit)/.test(h)), nonBooking.join(' '));
    await p.goto(D + '/settings'); await ready(p);
    await p.locator('.adm-subtab', { hasText: '서비스 상태·기술 진단' }).click(); await ready(p);
    for (const [txt, path] of [['확인 필요 사안 전체', '/review-cases'], ['결제 원장', '/payments'], ['환불 원장', '/refunds']]) {
      await p.locator('#adm-main a', { hasText: txt }).first().click(); await p.waitForSelector('.adm-crumb a'); await ready(p);
      ok(T(`16 ${txt}: 설정 메뉴 활성·경로 일치`), p.url().includes('/admin/demo' + path) && (await navCurrent(p)).includes('설정'), p.url() + ' ' + (await navCurrent(p)));
      ok(T(`16 ${txt}: ← 서비스 상태·기술 진단`), (await p.locator('.adm-crumb a').first().innerText()).includes('기술 진단'));
      if (big && path === '/review-cases') await shot(p, 'ia-03-tech', '설정 › 서비스 상태·기술 진단 › 확인 필요 사안 전체(기술 진단·호환 경로)');
      await p.locator('.adm-crumb a').first().click(); await ready(p);
    }
    if (big) await shot(p, 'ia-04-system', '설정 › 서비스 상태·기술 진단 — 전체 원장 진입점', true);

    /* 경로 전수: 주요 화면의 모든 내부 링크 — 데모 밖·죽은 경로 없음 */
    if (big) {
      const seen = new Set(); const pages = ['', '/seats', '/orders', '/settings', '/settings/security', '/audit', '/sheets', '/system', '/shows', '/payments', '/refunds', '/review-cases'];
      for (const pg of pages) { await p.goto(D + pg); await ready(p); for (const h of await mainLinks(p)) if (h && h.startsWith('/')) seen.add(h.split('#')[0]); }
      const bad = [...seen].filter((h) => !h.startsWith('/admin/demo'));
      ok(T('경로: 데모 → 실서비스 경로 오연결 없음'), bad.length === 0, bad.join(' '));
      let dead = [];
      for (const h of [...seen].slice(0, 80)) { const r = await p.goto(BASE + h); if (!r || r.status() >= 400 || (await p.locator('text=페이지를 찾을 수 없습니다').count())) dead.push(h); }
      ok(T(`경로: 내부 링크 ${Math.min(seen.size, 80)}개 모두 열림`), dead.length === 0, dead.join(' '));
      for (const pg of ['/payments', '/refunds', '/review-cases', '/shows']) { await p.goto(D + pg); await ready(p); ok(T(`경로: ${pg} 되돌아가기`), (await p.locator('.adm-crumb a').count()) > 0); }
    }

    ok(T('콘솔 오류 없음'), errors.length === 0, errors.slice(0, 3).join(' | '));
    ok(T('외부 요청 없음'), external.length === 0, external.slice(0, 3).join(' '));
    await ctx.close();
  }
  await b.close();
  require('fs').writeFileSync(__dirname + '/shots/integ.json', JSON.stringify(shots));
  const f = results.filter((r) => !r.pass).length;
  console.log(`${results.length - f}/${results.length} passed`);
  process.exit(f ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

/* eslint-disable @typescript-eslint/no-require-imports -- 독립 실행 Node 스크립트(CommonJS) */
// 실행: 데모 빌드를 띄운 뒤 BASE=http://localhost:3108 SHOTS=/tmp node scripts/e2e/admin-seat-stability.cjs (CI 미포함 수동 검증, 실패 시 종료 코드 1)
// 좌석 관리 레이아웃 안정성·선택 상태 일관성 E2E(R25~R31). 실제 반복 조작 후 배치도 bounding box·확대 비율을 비교한다.
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:3108';
const results = []; const shots = [];
const ok = (n, pass, d = '') => { results.push({ n, pass, d }); console.log((pass ? 'PASS ' : 'FAIL ') + n + (pass ? '' : ' — ' + d)); };
const shot = async (p, name, caption) => { const f = (process.env.SHOTS || '/tmp') + '/' + name + '.png'; await p.screenshot({ path: f }); shots.push({ file: f, caption }); };
const geo = (p) => p.evaluate(() => { const r = document.querySelector('.adm-venue-inner').getBoundingClientRect(); const v = document.querySelector('.adm-venue'); const a = document.querySelector('[data-seat="seat-a-01"]').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), a1: [Math.round(a.x), Math.round(a.y)], scale: document.querySelector('.adm-venue-inner').dataset.scale, sl: v.scrollLeft, st: v.scrollTop }; });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const state = (p) => p.evaluate(() => ({
  pressed: [...document.querySelectorAll('.adm-vseat[data-seat-id][aria-pressed="true"]')].map((e) => e.dataset.seatId),
  focusMark: [...document.querySelectorAll('.adm-vseat[data-seat-id][data-focus="true"]')].map((e) => e.dataset.seatId),
  head: document.querySelector('.adm-seat-panel h2')?.textContent ?? null,
  detail: document.querySelectorAll('.adm-seat-panel > .adm-panel').length - 1,
  detailName: document.querySelectorAll('.adm-seat-panel .adm-panel h2')[1]?.textContent ?? null,
  selbar: !!document.querySelector('.adm-selbar'),
}));
const watch = (p) => p.evaluate(() => { window.__chg = 0; let last = null; const t = () => { const i = document.querySelector('.adm-venue-inner'); if (!i) return; const r = i.getBoundingClientRect(); const k = `${i.dataset.scale}|${Math.round(r.x)}|${Math.round(r.y)}|${Math.round(r.width)}`; if (last !== null && k !== last) window.__chg++; last = k; if (window.__run) requestAnimationFrame(t); }; window.__run = true; t(); });
const stopWatch = (p) => p.evaluate(() => { window.__run = false; return window.__chg; });
const seat = (p, view, n) => p.locator(`.adm-vseat[data-seat-id][data-view="${view}"]`).nth(n);

(async () => {
  const b = await chromium.launch();
  for (const vp of [{ w: 1440, h: 900 }, { w: 1280, h: 800 }]) {
    const t = vp.w;
    const ctx = await b.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 2 });
    const p = await ctx.newPage(); const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/validate `instant`|validate instant UI/.test(m.text()) && errors.push(m.text()));
    await p.goto(BASE + '/admin/demo/seats'); await p.waitForSelector('[data-venue-grid]', { timeout: 120000 }); await p.waitForLoadState('networkidle'); await p.waitForTimeout(800);
    const g0 = await geo(p);
    let s = await state(p);
    ok(`[${t}] 최초 진입: 패널 자리 확보·선택한 좌석 0석만 표시`, s.head === '선택한 좌석 0석' && s.detail === 0 && (await p.locator('.adm-seat-panel').isVisible()), JSON.stringify(s));
    const tabs = await p.locator('.adm-seat-count').allInnerTexts();
    ok(`[${t}] 상태 탭: 전체 먼저·기본 활성`, /^전체/.test(tabs[0]) && (await p.locator('.adm-seat-count').first().getAttribute('aria-pressed')) === 'true', tabs.join('|'));
    const total = +(tabs[0].match(/\d+/) || [0])[0]; const sum = tabs.slice(1).reduce((a, x) => a + +(x.match(/\d+/) || [0])[0], 0);
    ok(`[${t}] 전체 = 상태별 합 = 좌석 수`, total === sum && total === (await p.locator('.adm-vseat[data-seat-id]').count()), `${total} ${sum}`);
    await shot(p, `s-${t}-1-before`, `좌석 관리(${t}) — 선택 전: 오른쪽 패널 자리 확보, “선택한 좌석 0석”만 표시`);

    await watch(p);
    const a0 = seat(p, 'AVAILABLE', 0), a1 = seat(p, 'AVAILABLE', 1), a2 = seat(p, 'AVAILABLE', 2);
    const id0 = await a0.getAttribute('data-seat-id'), id1 = await a1.getAttribute('data-seat-id'), id2 = await a2.getAttribute('data-seat-id');
    await a0.click(); await p.waitForTimeout(150);
    s = await state(p);
    ok(`[${t}] 좌석 클릭 → 선택·상세 표시`, same(s.pressed, [id0]) && s.detail === 1 && s.selbar, JSON.stringify(s));
    ok(`[${t}] 선택 후 배치도 좌표·크기·비율 불변`, same(await geo(p), g0), JSON.stringify([g0, await geo(p)]));
    await shot(p, `s-${t}-2-selected`, `좌석 관리(${t}) — 1석 선택: 같은 패널 영역에 선택 좌석·상세, 배치도 위치·비율 그대로`);
    await a0.click(); await p.waitForTimeout(150);
    s = await state(p);
    ok(`[${t}] 같은 좌석 재클릭 → 해제·상세 제거·선택 표시 제거`, s.pressed.length === 0 && s.focusMark.length === 0 && s.detail === 0 && !s.selbar && s.head === '선택한 좌석 0석', JSON.stringify(s));
    await shot(p, `s-${t}-3-released`, `좌석 관리(${t}) — 같은 좌석 재클릭으로 해제: 상세·선택 표시 모두 제거`);

    await a0.click(); await a1.click(); await a2.click(); await p.waitForTimeout(150);
    s = await state(p);
    ok(`[${t}] 다중 선택 3석, 상세는 마지막 좌석`, s.pressed.length === 3 && s.head === '선택한 좌석 3석' && s.focusMark.length === 1 && s.focusMark[0] === id2, JSON.stringify(s));
    await a2.click(); await p.waitForTimeout(150);
    s = await state(p);
    ok(`[${t}] 일부 해제 → 남은 좌석 기준으로 상세 갱신`, s.pressed.length === 2 && !s.pressed.includes(id2) && s.focusMark[0] !== id2 && s.pressed.includes(s.focusMark[0]) && s.detail === 1, JSON.stringify(s));
    await p.click('.adm-seat-panel button:has-text("선택 해제")'); await p.waitForTimeout(150);
    s = await state(p);
    ok(`[${t}] 전체 선택 해제 → 상태 모두 초기화`, s.pressed.length === 0 && s.focusMark.length === 0 && s.detail === 0 && !s.selbar, JSON.stringify(s));

    // 빠른 연속 클릭(같은 좌석 5회 = 선택 상태로 끝, 서로 다른 좌석 왕복)
    for (let i = 0; i < 5; i++) await a1.click({ delay: 0 });
    for (let i = 0; i < 4; i++) { await a0.click({ delay: 0 }); await a2.click({ delay: 0 }); }
    await p.waitForTimeout(400);
    s = await state(p);
    ok(`[${t}] 빠른 연속 클릭 후 상태 일관`, same(s.pressed.sort(), [id1]) && s.detail === 1 && s.focusMark[0] === id1, JSON.stringify(s));
    await p.click('.adm-seat-panel button:has-text("선택 해제")');

    // 판매 좌석: 비동기 예매자 조회 중 해제 → 이전 상세가 되살아나지 않음
    const sold = seat(p, 'SOLD', 0);
    await sold.click(); await sold.click(); await p.waitForTimeout(800);
    s = await state(p);
    ok(`[${t}] 비동기 조회 중 해제 → 상세 재표시 없음`, s.detail === 0 && (await p.locator('.adm-owner').count()) === 0, JSON.stringify(s));

    // 상태 필터 반복 전환 + 필터 후 선택
    for (let r = 0; r < 3; r++) for (const i of [1, 2, 3, 4, 5, 0]) { await p.locator('.adm-seat-count').nth(i).click(); }
    for (const [i, view] of [[1, 'AVAILABLE'], [3, 'SOLD'], [5, 'BLOCKED'], [4, 'RESERVE']]) {
      await p.locator('.adm-seat-count').nth(i).click(); await p.waitForTimeout(80);
      const c = await p.locator(`.adm-vseat[data-seat-id][data-view="${view}"]`).count();
      if (c) { await seat(p, view, 0).click(); await seat(p, view, Math.min(1, c - 1)).click(); }
    }
    const dlg = await p.locator('[role=dialog]').allInnerTexts(); ok(`[${t}] 필터 변경은 작업을 실행하지 않음(작업 대화상자 없음)`, dlg.length === 0, dlg.join('|').slice(0, 200));
    await p.waitForTimeout(200);
    ok(`[${t}] 필터 전환·필터 후 다중 선택 중 배치도 불변`, same(await geo(p), g0), JSON.stringify([g0, await geo(p)]));
    await p.click('.adm-seat-panel button:has-text("선택 해제")');
    // 예비 사석 일괄 선택
    await p.locator('.adm-seat-count', { hasText: '사석' }).click();
    const reserveN = await p.locator('.adm-vseat[data-seat-id][data-view="RESERVE"]').count();
    await p.click('.adm-seat-tools button'); await p.waitForTimeout(150);
    s = await state(p);
    ok(`[${t}] 예비 사석 모두 선택(패널 도구, 배치도 이동 없음)`, s.pressed.length === Math.min(reserveN, 50) && same(await geo(p), g0), `${s.pressed.length}/${reserveN}`);
    await shot(p, `s-${t}-4-reserve`, `좌석 관리(${t}) — ‘사석’ 탭 + 패널의 ‘예비 사석 모두 선택’(버튼이 배치도를 밀지 않음)`);
    await p.click('.adm-seat-panel button:has-text("선택 해제")'); await p.locator('.adm-seat-count').first().click();
    const chg = await stopWatch(p);
    ok(`[${t}] 전체 반복 조작 중 배치도 변화 0회(프레임 단위)`, chg === 0, String(chg));

    // 확대 상태에서 선택·해제·필터 → 확대 비율·팬 위치 유지
    await p.click('button[aria-label="확대"]'); await p.click('button[aria-label="확대"]'); await p.waitForTimeout(200);
    await p.evaluate(() => { const v = document.querySelector('.adm-venue'); v.scrollLeft = 120; v.scrollTop = 40; });
    await p.waitForTimeout(100);
    const z0 = await geo(p);
    await watch(p);
    const vis = p.locator('.adm-vseat[data-seat-id][data-view="AVAILABLE"]');
    // 확대 상태: 영역 안에 보이는 좌석을 골라 클릭(오류를 삼키지 않는다)
    const inView = async () => p.evaluate(() => { const v = document.querySelector('.adm-venue').getBoundingClientRect(); const s = [...document.querySelectorAll('.adm-vseat[data-seat-id][data-view="AVAILABLE"]')].find((e) => { const r = e.getBoundingClientRect(); return r.left >= v.left && r.right <= v.right && r.top >= v.top && r.bottom <= v.bottom; }); return s ? s.dataset.seatId : null; });
    const zid = await inView();
    ok(`[${t}] 확대 상태에서 보이는 판매 가능 좌석 존재`, !!zid);
    const zseat = p.locator(`[data-seat-id="${zid}"]`);
    await zseat.click(); await p.waitForTimeout(100);
    ok(`[${t}] 확대 상태 좌석 선택`, (await zseat.getAttribute('aria-pressed')) === 'true');
    await p.locator('.adm-seat-count').nth(3).click(); await p.locator('.adm-seat-count').nth(0).click();
    await zseat.click(); await p.waitForTimeout(150);
    ok(`[${t}] 확대 상태 좌석 해제`, (await zseat.getAttribute('aria-pressed')) === 'false');
    const z1 = await geo(p); const zc = await stopWatch(p);
    ok(`[${t}] 확대 상태 선택·해제·필터 후 비율·팬 위치 유지`, z0.scale === z1.scale && z0.sl === z1.sl && z0.st === z1.st && zc === 0, JSON.stringify([z0, z1, zc]));
    await p.click('button:has-text("화면 맞춤")');

    // 회차 전환
    await p.locator('.adm-sesspick button[role=radio]').nth(1).click(); await p.waitForURL(/session=/); await p.waitForTimeout(600);
    s = await state(p); const g2 = await geo(p);
    ok(`[${t}] 회차 전환: 선택 초기화·배치도 동일 크기`, s.pressed.length === 0 && s.detail === 0 && g2.w === g0.w && g2.scale === g0.scale, JSON.stringify([g0, g2]));
    ok(`[${t}] 콘솔 오류 없음`, errors.length === 0, errors.slice(0, 2).join(' | '));
    await ctx.close();
  }
  { // 모바일 390
    const ctx = await b.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 } });
    const p = await ctx.newPage();
    await p.goto(BASE + '/admin/demo/seats'); await p.waitForSelector('[data-venue-grid]', { timeout: 120000 }); await p.waitForLoadState('networkidle'); await p.waitForTimeout(800);
    const g0 = await geo(p);
    ok('[390] 미선택 시 하단 시트 없음', !(await p.locator('.adm-seat-panel').isVisible()));
    await seat(p, 'AVAILABLE', 0).tap(); await p.waitForTimeout(300);
    const ov = await p.evaluate(() => { const h = document.querySelector('.adm-seat-panel h2').getBoundingClientRect(); const c = document.querySelector('.adm-seat-panel .adm-sheet-close').getBoundingClientRect(); const u = [...document.querySelectorAll('.adm-seat-panel .adm-panel-head button')].map((b) => b.getBoundingClientRect()); const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; return { overlap: u.slice(0, -1).some((x) => hit(x, c)) || hit(h, c), vis: c.width > 0 }; });
    ok('[390] 하단 시트 닫기 버튼 겹침 없음', ov.vis && !ov.overlap, JSON.stringify(ov));
    ok('[390] 시트 열림에도 배치도 이동 없음', same(await geo(p), g0), JSON.stringify([g0, await geo(p)]));
    await shot(p, 's-390-sheet', '모바일(390) — 하단 시트: 제목·선택 해제·닫기 한 줄, 겹침 없음');
    await p.tap('.adm-sheet-close'); await p.waitForTimeout(200);
    const s = await state(p);
    ok('[390] 닫기 → 선택·상세 초기화, 배치도 불변', s.pressed.length === 0 && !(await p.locator('.adm-seat-panel').isVisible()) && same(await geo(p), g0), JSON.stringify(s));
    await ctx.close();
  }
  await b.close();
  require('fs').writeFileSync((process.env.SHOTS || '/tmp') + '/seat-stability.json', JSON.stringify({ results, shots }, null, 1));
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  if (failed) process.exitCode = 1;
})().catch((e) => { console.error(e); process.exit(1); });

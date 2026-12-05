#!/usr/bin/env node
/**
 * Browser-level mobile layout regression for Cosmos Explorer.
 * Emulates iPhone-sized touch viewports in Chromium; this does NOT replace
 * verification on physical iPhone Safari.
 */
import { chromium, devices } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const url = process.env.COSMOS_TEST_URL || 'http://127.0.0.1:8765/';
const chromePath = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const browser = await chromium.launch({ executablePath: chromePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader'] });
await fs.mkdir('artifacts/mobile-smoke', { recursive: true });
const sizes = [
  { width: 320, height: 568 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 844, height: 390, landscape: true },
  { width: 932, height: 430, landscape: true },
  { width: 768, height: 1024 },
];
try {
  for (const { width, height, landscape = false } of sizes) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    // Prefer the checked-in copy for deterministic catalog coverage;
    // it avoids a current upstream change during this layout smoke test.
    await page.route('https://raw.githubusercontent.com/maveric-007/cosmos-explorer/main/data/**', route => route.abort());
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => document.querySelector('#sceneStatus')?.textContent?.startsWith('Renderer ready'), { timeout: 60000 });
    // The main solar-system experience must include the moving Galactic
    // reference frame, while retaining the source ephemeris Sun-centered view.
    assert.equal(await page.locator('#quickMode').inputValue(), 'motion', `${width}px: moving Solar System is not default`);
    assert.match(await page.locator('#dateLabel').textContent(), /Oct 2026/);
    // Move the one global simulation epoch, then change representations.
    // Neither a new view nor a cosmological lookback query may reset it.
    await page.locator('#dateSlider').evaluate(el => {
      el.value = '37';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.match(await page.locator('#dateLabel').textContent(), /\+37 yr/);
    const beforeNav = await page.evaluate(() => window.cosmosNavigationQA());
    await page.locator('#quickMode').selectOption('solar');
    const afterNav = await page.evaluate(() => window.cosmosNavigationQA());
    assert.equal(afterNav.epochYears, beforeNav.epochYears);
    assert.equal(afterNav.phi, beforeNav.phi);
    assert.equal(afterNav.theta, beforeNav.theta);
    await page.locator('#scaleSlider').evaluate(el => {
      el.value = '18'; el.dispatchEvent(new Event('input', {bubbles:true}));
    });
    await page.waitForFunction(() => window.cosmosNavigationQA().zoomGoal === null);
    // Traverse every scale boundary in both directions with a fixed epoch.
    const anchor = await page.evaluate(() => window.cosmosNavigationQA());
    const stops = [[19,'solar'],[20,'local'],[39,'local'],[40,'milky'],[57,'milky'],[58,'galaxies'],[78,'galaxies'],[79,'universe'],[100,'universe']];
    for (const [scale, mode] of [...stops, ...stops.slice().reverse(), [18,'solar']]) {
      await page.locator('#scaleSlider').evaluate((el, value) => {
        el.value = String(value); el.dispatchEvent(new Event('input', {bubbles:true}));
      }, scale);
      await page.waitForFunction(() => window.cosmosNavigationQA().zoomGoal === null);
      const nav = await page.evaluate(() => window.cosmosNavigationQA());
      assert.equal(nav.mode, mode, 'scale '+scale);
      assert.equal(nav.epochYears, anchor.epochYears);
      assert.equal(nav.phi, anchor.phi);
      assert.equal(nav.theta, anchor.theta);
      assert.deepEqual(nav.observerAU, anchor.observerAU);
      assert.ok(Number.isFinite(nav.radiusAU) && nav.radiusAU > 0);
      assert.ok(Number.isFinite(nav.distance) && nav.distance > 0);
      if (mode !== 'milky') assert.deepEqual(nav.target, [0,0,0]);
      else assert.ok(nav.target.every(Number.isFinite) && nav.target.some(v => v !== 0));
    }
    const beforeRebuild = await page.evaluate(() => window.cosmosNavigationQA());
    await page.locator('#showTracks').evaluate(el => el.click());
    const afterRebuild = await page.evaluate(() => window.cosmosNavigationQA());
    assert.equal(afterRebuild.distance, beforeRebuild.distance);
    assert.equal(afterRebuild.phi, beforeRebuild.phi);
    assert.equal(afterRebuild.theta, beforeRebuild.theta);
    assert.equal(await page.locator('#selectedName').textContent(), 'Earth');
    assert.match(await page.locator('#dateLabel').textContent(), /\+37 yr/);
    assert.match(await page.locator('#dateLabel').textContent(), /Kepler model/);
    await page.locator('#quickMode').selectOption('milky');
    assert.match(await page.locator('#dateLabel').textContent(), /\+37 yr/);
    await page.locator('#quickMode').selectOption('universe');
    assert.match(await page.locator('#dateLabel').textContent(), /\+37 yr/);
    await page.locator('#dateSlider').evaluate(el => {
      el.value = '-5000000000';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.locator('#quickMode').selectOption('motion');
    assert.equal(await page.locator('#selectedName').textContent(), 'Sun');
    assert.match(await page.locator('#dateLabel').textContent(), /\+37 yr/);
    // Hypothetical Planet Nine is opt-in, named explicitly, and navigable.
    const ninth = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('#objects button')];
      const toggle = buttons.find(b => b.textContent.includes('Show Planet Nine hypothesis'));
      if (!toggle) return false;
      toggle.click();
      const listed = [...document.querySelectorAll('#objects button')].some(
        b => b.textContent.trim() === 'Planet Nine (hypothesis)');
      const hide = [...document.querySelectorAll('#objects button')].find(
        b => b.textContent.includes('Hide Planet Nine hypothesis'));
      hide?.click();
      return listed;
    });
    assert.equal(ninth, true, 'optional unconfirmed Planet Nine is missing');

    await page.locator('#quickMode').selectOption('system');
    await page.waitForFunction(() => document.querySelector('#selectedName')?.textContent === 'TRAPPIST-1', { timeout: 30000 });
    await page.waitForFunction(() => document.querySelector('#systemEmptyHint')?.hidden === true, { timeout: 30000 });
    // Mode switches update the DOM immediately, but mobile stage fitting runs
    // on the following animation frame. Inspect only after it settles.
    await page.waitForTimeout(140);
    const data = await page.evaluate(() => {
      const box = id => document.getElementById(id).getBoundingClientRect();
      const header = box('quickMode'), search = box('hostSearch'), stage = box('stage'), nav = box('scaleSlider'), canvas = box('scene');
      return {
        htmlWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
        headerBottom: header.bottom, searchBottom: search.bottom, stageTop: stage.top, stageBottom: stage.bottom, navTop: nav.top,
        stageWidth: stage.width, stageHeight: stage.height, canvasWidth: canvas.width, canvasHeight: canvas.height,
        systemSelected: document.getElementById('selectedName').textContent,
        hintHidden: document.getElementById('systemEmptyHint').hidden,
        hostCount: document.getElementById('hostMatches').options.length,
        fieldVisible: getComputedStyle(document.getElementById('hostSearch')).display !== 'none'
      };
    });
    assert.ok(data.htmlWidth <= data.clientWidth + 2, `${width}px: horizontal overflow (${data.htmlWidth}/${data.clientWidth})`);
    assert.ok(data.stageHeight >= (width <= 760 || landscape ? 90 : 230), `${width}px: stage collapsed`);
    assert.ok(Math.abs(data.stageWidth - data.canvasWidth) <= 2, `${width}px: canvas width mismatch`);
    assert.ok(Math.abs(data.stageHeight - data.canvasHeight) <= 2, `${width}px: canvas height mismatch`);
    assert.ok(data.hostCount > 0 && data.fieldVisible, `${width}px: system search unusable`);
    if (width <= 760 || landscape) {
      assert.ok(data.headerBottom < data.searchBottom && data.searchBottom <= data.stageTop + 4, `${width}px: search not above scene`);
      assert.ok(data.stageBottom < data.navTop + 4, `${width}px: navigation overlaps scene`);
    }

    // A control that is below the page fold is not usable as a first-screen
    // control, even if document.scrollWidth reports no horizontal overflow.
    const cockpit = await page.evaluate(() => {
      const bounds = id => {
        const r=document.getElementById(id).getBoundingClientRect();
        return { left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height };
      };
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = window.visualViewport?.height || window.innerHeight;
      const interactive = [...document.querySelectorAll('.frame button,.frame input,.frame select,.frame summary')]
        .filter(el=>el.getClientRects().length && getComputedStyle(el).visibility!=='hidden' && getComputedStyle(el).display!=='none')
        .map(el=>({id:el.id||el.textContent.trim().slice(0,36),left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right}));
      return { viewportWidth,viewportHeight,play:bounds('playPause'),scale:bounds('scaleSlider'),time:bounds('dateSlider'),
        search:bounds('hostSearch'),stage:bounds('stage'),interactive,
        mobile:matchMedia('(max-width:760px), (max-width:1100px) and (max-height:550px) and (pointer:coarse)').matches };
    });
    const breakdown = await page.evaluate(() => {
      const rect = selector => {const r=document.querySelector(selector).getBoundingClientRect();return {top:+r.top.toFixed(1),bottom:+r.bottom.toFixed(1),height:+r.height.toFixed(1)};};
      return {header:rect('.frame>header'),host:rect('.frame>.host-tools'),stage:rect('#stage'),
        navigation:rect('.frame>.navigation-controls'),controls:rect('.frame>.controls'),
        visualHeight:window.visualViewport?.height,innerHeight:window.innerHeight,
        stageCSS:getComputedStyle(document.documentElement).getPropertyValue('--cosmos-stage-mobile-height')};
    });
    console.log(JSON.stringify({viewport:`${width}x${height}`,mode:'system',breakdown}));
    for (const control of cockpit.interactive)
      assert.ok(control.left >= -3 && control.right <= cockpit.viewportWidth + 3,
        `${width}x${height}: ${control.id} is outside the horizontal viewport [${control.left},${control.right}]`);
    if (cockpit.mobile) {
      assert.ok(cockpit.scale.top >= -2 && cockpit.time.bottom <= cockpit.viewportHeight + 12,
        `${width}x${height}: scale/time slider pushed outside initial visible screen`);
      assert.ok(cockpit.play.bottom <= cockpit.viewportHeight + 12,
        `${width}x${height}: playback controls below initial visible screen (${cockpit.play.bottom}/${cockpit.viewportHeight})`);
      assert.ok(cockpit.stage.height >= 90,`${width}x${height}: scene too small`);
      assert.ok(cockpit.search.top < cockpit.stage.top,`${width}x${height}: system search must precede scene`);
    }
    assert.deepEqual(errors, [], `${width}px: runtime exceptions`);
    // Viewport-only screenshot: full-page mobile capture can temporarily resize
    // visualViewport and invalidate subsequent first-screen assertions.
    await page.screenshot({ path: `artifacts/mobile-smoke/planetary-${width}.png`, fullPage: false });
    await page.locator('#quickMode').selectOption('local');
    await page.waitForFunction(() => document.querySelector('#selectedName')?.textContent === 'Proxima Centauri');
    const local = await page.evaluate(() => ({width:document.documentElement.scrollWidth,client:document.documentElement.clientWidth}));
    assert.ok(local.width <= local.client + 2, `${width}px: nearby-star overflow`);

    if (width <= 760 || landscape) {
      // The ordinary nearby-star view must also keep the main controls above
      // the fold, and the hidden system search must not steal their space.
      await page.waitForTimeout(80);
      const ordinary = await page.evaluate(() => {
        const r=id=>document.getElementById(id).getBoundingClientRect();
        return {bottom:r('playPause').bottom, scale:r('scaleSlider').top,
          top:r('stage').top, height:r('stage').height,
          viewport:window.visualViewport?.height||window.innerHeight,
          stageCSS:getComputedStyle(document.documentElement).getPropertyValue('--cosmos-stage-mobile-height')};
      });
      assert.ok(ordinary.bottom <= ordinary.viewport + 12,
        `${width}x${height}: nearby-star playback below visible phone screen (${ordinary.bottom}/${ordinary.viewport})`);
      assert.ok(ordinary.scale >= ordinary.top,
        `${width}x${height}: nearby-star slider before canvas unexpectedly`);
    }

    console.log(JSON.stringify({ viewport: width, status: 'PASS', planetaryHost: data.systemSelected, systemSearchBeforeScene: width <= 760 || landscape, stageHeight: data.stageHeight }));
    // Regression for the real iPhone screenshot: Sun swallowed Venus/Earth
    // and Jupiter was a huge disk. Rendering must remain bounded even under
    // extreme touch zoom while orbital separations remain legible.
    await page.locator('#quickMode').selectOption('motion');
    await page.locator('#dateSlider').evaluate(el => {
      el.value = '84';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForFunction(() => window.cosmosMotionQA?.().markers?.length >= 9);
    const normal = await page.evaluate(() => window.cosmosMotionQA());
    assert.equal(normal.mode, 'motion');
    assert.ok(normal.markers.some(m => m.name === 'Sun'));
    const byName = name => normal.markers.find(m => m.name === name);
    const sun = byName('Sun');
    const earth = byName('Earth');
    const mercury = byName('Mercury');
    const separation = (a,b) => Math.hypot(a.objectX-b.objectX,a.objectY-b.objectY,a.objectZ-b.objectZ);
    assert.ok(separation(sun,mercury) > 6, `${width}px: Mercury orbit still buried in Sun`);
    assert.ok(separation(sun,earth) > 14, `${width}px: Earth orbit still buried in Sun`);
    await page.locator('#scene').evaluate(canvas => canvas.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -9000, bubbles: true, cancelable: true })
    ));
    await page.waitForTimeout(125);
    const close = await page.evaluate(() => window.cosmosMotionQA());
    assert.ok(close.cameraDistance <= 5, `${width}px: test failed to zoom in`);
    for(const m of close.markers){
      const cap = m.name === 'Sun' ? 9 : (['Jupiter'].includes(m.name) ? 5.5 : 5);
      assert.ok(m.projectedRadiusPx <= cap + 0.1,
        `${width}px: ${m.name} is ${m.projectedRadiusPx}px radius, expected at most ${cap}px`);
    }
    if(width===390) await page.screenshot({
      path: 'artifacts/mobile-smoke/moving-close-390.png', fullPage:false
    });

    // A 425-year motion window must slide without resetting the shared epoch.
    await page.locator('#quickMode').selectOption('motion');
    await page.locator('#dateSlider').evaluate(el => {
      el.value = '425';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.locator('#playPause').evaluate(el => el.click());
    await page.waitForFunction(
      () => Number(document.getElementById('dateSlider').value) < 400,
      { timeout: 15000 });
    assert.match(await page.locator('#dateLabel').textContent(), /\+42[5-9] yr/,
      `${width}px: playback reset instead of advancing past window boundary`);
    await context.close();
  }
} finally { await browser.close(); }

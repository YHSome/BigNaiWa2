"""Smoke-test the ordinary game's TinyWebDB leaderboard without writing live data."""
from pathlib import Path
from urllib.parse import parse_qs
import json
import time
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
EDGE = r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'

def wait(page, expression):
    page.wait_for_function(expression, polling=50, timeout=10000)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=EDGE)
    for width, height in [(1440, 1000), (393, 852)]:
        page = browser.new_page(viewport=dict(width=width, height=height), reduced_motion='reduce')
        page.set_default_timeout(10000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        store, calls = {}, []
        fails = {'update': False}
        now = int(time.time() * 1000)
        for i in range(30):
            store[f'dnw_{i}'] = json.dumps({'n': f'守卫{i}', 's': 99999 if i < 10 else 12*i, 't': now-30000+i*1000})

        def api(route):
            params = {k:v[0] for k,v in parse_qs(route.request.post_data or '').items()}
            assert params['user'] == 'danaiwa2' and params['secret'] == 'bbeb503b'
            assert route.request.url == 'https://tinywebdb.appinventor.space/api'
            calls.append(params)
            if params['action'] == 'update':
                if fails['update']:
                    route.fulfill(status=503, body='temporary failure')
                    return
                store[params['tag']] = params['value']
                body = ''
            elif params['action'] == 'search':
                keys = list(reversed(store))
                start, count = int(params['no'])-1, int(params['count'])
                body = json.dumps({k:store[k] for k in keys[start:start+count]})
            else:
                raise AssertionError('Unexpected action: ' + params['action'])
            route.fulfill(content_type='application/json', body=body)

        page.route('https://tinywebdb.appinventor.space/**', api)
        page.add_init_script("window.requestAnimationFrame=()=>0;localStorage.setItem('danaiwa.mute.v1','1');")
        page.goto((ROOT/'v2/index.html').as_uri())
        page.get_by_role('button', name='开始防守').click()
        assert not calls, 'No automatic leaderboard fetch on game entry'
        page.evaluate('__DNW__.tryDrop()')
        page.locator('#boardBtn').click()
        wait(page, 'document.querySelectorAll(".board-row").length===20')
        rows = page.locator('.board-row').all_text_contents()
        assert not any('99999' in row for row in rows), rows
        assert page.locator('.board-score').first.inner_text() == '348'
        assert len(calls) == 2 and all(c['action']=='search' for c in calls)
        page.evaluate('window.stepBefore=DanaiwaRuntime.step;__DNW__.update(1/60)')
        assert page.evaluate('stepBefore===DanaiwaRuntime.step'), 'Game must pause behind leaderboard'
        page.locator('#nickInput').fill('练习守卫')
        page.locator('#nickInput').press('R')
        assert page.evaluate('__DNW__.state.balls.length===1'), 'Nickname keys must not restart the game'
        page.locator('#nickInput').fill('奶家守卫')
        page.locator('#nickInput').press('Enter')
        page.keyboard.press('Escape')
        assert not page.locator('#boardModal').evaluate('e=>e.open')

        page.evaluate('__DNW__.state.score=600;__DNW__.state.best=600;__DNW__.gameOver()')
        wait(page, 'document.querySelector("#submitMsg").textContent.includes("已上榜")')
        updates = [call for call in calls if call['action']=='update']
        assert len(updates)==1
        assert json.loads(updates[0]['value'])['s']==600
        assert json.loads(updates[0]['value'])['n']=='奶家守卫'
        before = len(updates)
        # Playing and seeking a replay must never resubmit a score.
        page.evaluate('''() => {const seek=document.querySelector('#highlightSeek');seek.value=0;seek.dispatchEvent(new Event('input'));seek.dispatchEvent(new Event('change'));}''')
        assert len([c for c in calls if c['action']=='update'])==before
        page.locator('#boardBtn2').click()
        wait(page, 'document.querySelectorAll(".board-row").length===20 && document.querySelector(".board-score").textContent==="600"')
        assert page.locator('.board-row.is-mine').count() in [0,1]
        shots = ROOT/'screenshots'
        shots.mkdir(exist_ok=True)
        page.locator('#boardModal').screenshot(path=str(shots/f'leaderboard-{width}.png'))
        page.keyboard.press('Escape')
        page.locator('.end-card').screenshot(path=str(shots/f'leaderboard-result-{width}.png'))

        page.evaluate('''() => {DanaiwaBoard.setName('傻X逼');__DNW__.reset();__DNW__.state.score=720;__DNW__.gameOver();}''')
        assert len([c for c in calls if c['action']=='update'])==before
        assert '不上榜' in page.locator('#submitMsg').inner_text()
        page.locator('#editNameBtn').click()
        page.locator('#nickInput').fill('练习守卫')
        page.locator('#nickInput').press('Enter')
        page.keyboard.press('Escape')
        page.locator('#submitBtn').click()
        wait(page, 'document.querySelector("#submitMsg").textContent.includes("720 分")')
        assert len([c for c in calls if c['action']=='update'])==before+1
        fails['update'] = True
        page.evaluate('__DNW__.reset();__DNW__.state.score=840;__DNW__.gameOver()')
        wait(page, 'document.querySelector("#submitMsg").textContent.includes("提交失败")')
        assert page.locator('#submitBtn').is_visible()
        fails['update'] = False
        page.locator('#submitBtn').click()
        wait(page, 'document.querySelector("#submitMsg").textContent.includes("840 分")')
        assert not errors, errors
        assert not any(call['action']=='delete' for call in calls)
        print(width, 'passed: recent 20, ranking, paused dialog, score upload, nickname filtering, edit/retry, network retry, no deletions')
        page.close()
    browser.close()

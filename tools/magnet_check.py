"""Gate enemy, magnetic armor removal and replay smoke checks in Edge."""
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
CHECK = r"""() => {
  const g = __DNW__, b = DanaiwaEndless;
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  g.tryDrop();
  function spawn(wave) {
    g.reset();
    g.tryDrop();
    const s = b.save();
    Object.assign(s, {wave, started:true, spawned:0, spawnCount:6, untilSpawn:-10});
    b.restore(s, g.state.balls);
    b.update(0, g.state.balls);
    return b.save();
  }
  for (const wave of [6, 9, 18, 40]) {
    const s = spawn(wave);
    const gate = s.foes.find(f => f.rank === 5), bucket = s.foes.find(f => f.rank === 2);
    assert(Math.abs(gate.hp - bucket.hp * 1.5) <= .5, 'HP ratio at wave ' + wave);
    assert(gate.sprite === 9 && gate.html.includes('enemy-gate'), 'Standalone gate image');
  }
  assert(!spawn(5).foes.some(f => f.rank === 5), 'Gate unlocked too early');
  let s = spawn(6);
  const pieces = [80, 160].map(x => g.makeBall(x, 600, 0, 0, 0));
  g.state.balls.push(...pieces);
  s.foes.forEach(f => f.x = .8);
  s.foes.find(f => f.rank === 2).x = 1; // Partially entering bucket is eligible.
  const offscreen = structuredClone(s.foes.find(f => f.rank === 5));
  offscreen.x = 1.16;
  offscreen.id = s.nextActorId++;
  s.foes.push(offscreen);
  s.marks = [[pieces[0].id, 'magnet']];
  s.markExpires = 100;
  b.restore(s, g.state.balls);
  const before = b.save(), points = g.state.score;
  b.onMerge(...pieces);
  const after = b.save();
  for (let i = 0; i < before.foes.length; i++) {
    const old = before.foes[i], now = after.foes[i];
    const affected = [2,5].includes(old.rank) && old.x <= 1;
    assert(now.hp === old.hp - (affected ? old.armor : 0), 'Body HP preserved ' + i);
    assert(now.armor === (affected ? 0 : old.armor), 'Armor eligibility ' + i);
    assert(now.rank === old.rank, 'Original kill points retained');
    if (affected) assert(now.sprite === 0, 'Bare body sprite');
  }
  assert(g.state.score === points, 'Disarming must not award kill points');
  assert(document.querySelectorAll('.is-magnetized').length === 2, 'Metal attraction animation');
  assert(DanaiwaSession.getScript().effects.filter(e => e.type === 'magnetArmor').length === 2, 'Replay metal effects');
  // JSON checkpoint roundtrip preserves the disarmed actors.
  b.restore(JSON.parse(JSON.stringify(after)), g.state.balls);
  assert(JSON.stringify(b.save()) === JSON.stringify(after), 'Magnet checkpoint roundtrip');
  // A natural letter hit drops the gate and preserves the 54-point rank.
  s = spawn(6);
  const gate = s.foes.find(f => f.rank === 5);
  gate.x = .8;
  s.foes = [gate];
  s.letters = [{x:.8, damage:gate.armor, html:'<span class="flying-letter"></span>'}];
  b.restore(s, g.state.balls);
  b.update(0, g.state.balls);
  let hit = b.save();
  assert(hit.foes[0].armor === 0 && hit.foes[0].sprite === 0, 'Natural gate break');
  assert(document.querySelector('.armor-gate'), 'Gate drop animation');
  hit.letters = [{x:.8, damage:1000, html:'<span class="flying-letter"></span>'}];
  b.restore(hit, g.state.balls);
  b.update(0, g.state.balls);
  assert(g.state.score === 54, 'Gate kill points');
  // Restore an armored gate for visual inspection and verify independent simulation.
  s = spawn(6);
  s.foes.forEach((f,i) => { f.x = .46 + i * .095; f.html = f.html.replace(/left: [^;]+;/, 'left: ' + f.x * 100 + '%;'); });
  b.restore(s, g.state.balls);
  const script = DanaiwaSession.getScript();
  const model = DanaiwaRuntime.createSimulator(script);
  const scene = {runtime:DanaiwaRuntime.save(), core:g.save(), battle:b.save()};
  model.restore({scene});
  assert(JSON.stringify(model.battle.save()) === JSON.stringify(scene.battle), 'Independent gate replay restore');
  model.step();
  model.dispose();
  return 'HP scaling, wave unlock, armor removal, partial entry, animations, 54 points and replay passed';
}"""

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=EDGE)
    for width, height in [(1440, 900), (393, 852)]:
        page = browser.new_page(viewport={"width": width, "height": height})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.route('https://tinywebdb.appinventor.space/**', lambda route: route.fulfill(content_type='application/json', body='{}'))
        page.add_init_script("window.requestAnimationFrame=()=>0;localStorage.setItem('danaiwa.mute.v1','1');")
        page.goto((ROOT / "v2/index.html").as_uri())
        page.get_by_role("button", name="开始防守").click()
        print(width, page.evaluate(CHECK), flush=True)
        page.screenshot(path=str(ROOT / "tools" / f"gate-preview-{width}.png"))
        assert not errors, errors
        page.close()
    browser.close()

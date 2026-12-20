"""Verify deterministic replay in Edge. Run from the project root with Playwright installed."""
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
EDGE = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")

CHECK = r"""
({seed, interval, fixture}) => {
  const game = __DNW__;
  const battle = DanaiwaEndless;
  const runtime = DanaiwaRuntime;
  Math.random = () => seed / 4294967296;
  game.reset();
  for (let i = 0; i < 120; i++) game.update(1 / 60);
  if (fixture) {
    const pieces = [
      [190, 450, 10], [230, 450, 10],
      [85, 580, 4], [210, 610, 6], [335, 580, 5]
    ].map(([x, y, tier]) => {
      const ball = game.makeBall(x, y, tier, 0, 0);
      ball.landed = true;
      return ball;
    });
    game.state.balls.push(...pieces);
    const saved = battle.save();
    saved.heavyDrops = 2;
    saved.randomDrops = 1;
    saved.randomTier = 4;
    saved.flights = [{
      power: 'clear', target: pieces[3].id, elapsed: 0, duration: .72, popDuration: .2,
      x: 85, y: 580, goalX: 210, goalY: 610
    }];
    saved.shockwaves = [{ elapsed: 0, struck: [pieces[0].id] }];
    saved.marks = [[pieces[0].id, 'magnet']];
    saved.markExpires = 100;
    saved.foes = [
      {rank:5, sprite:9, hp:18, armor:14, x:.82, spriteLeftEdge:-.2715, spriteRightEdge:.2715},
      {rank:2, sprite:2, hp:12, armor:8, x:1, spriteLeftEdge:-.304, spriteRightEdge:.278}
    ].map(foe => ({
      ...foe, id:saved.nextActorId++, stride:0, speed:.02,
      html:`<span class="enemy-sprite ${foe.sprite === 9 ? 'enemy-gate' : ''}" style="left:${foe.x * 100}%;--depth:0px;--stride:0px"></span>`
    }));
    battle.restore(saved, game.state.balls);
  }
  const references = new Map();
  let drops = 0;
  for (let step = 0; step < 5400 && !game.state.over; step++) {
    if (step % interval === 0) {
      game.state.aimX = 25 + drops * 101 % 370;
      game.tryDrop();
      drops++;
    }
    game.update(1 / 60);
    if (step % 53 === 0) {
      references.set(runtime.step, {
        runtime: runtime.save(), core: game.save(), battle: battle.save()
      });
    }
  }
  if (!game.state.over) game.gameOver();
  const data = JSON.parse(JSON.stringify(DanaiwaSession.getScript()));
  if (fixture && data.effects.filter(event => event.type === 'magnetArmor').length !== 2) {
    throw new Error('Magnet fixture did not strip both metal armor types');
  }
  const model = runtime.createSimulator(data);

  function difference(actual, expected, path = '') {
    if (typeof actual === 'number' && typeof expected === 'number') {
      return Math.abs(actual - expected) > 1e-7 ? [path, actual, expected] : null;
    }
    if (actual === expected) return null;
    if (actual === null || expected === null ||
        typeof actual !== 'object' || typeof expected !== 'object') {
      return [path, actual, expected];
    }
    const keys = [...new Set([...Object.keys(actual), ...Object.keys(expected)])].sort();
    for (const key of keys) {
      const result = difference(actual[key], expected[key], path + '.' + key);
      if (result) return result;
    }
    return null;
  }

  for (let i = 0; i < data.checkpoints.length; i += 3) {
    const checkpoint = data.checkpoints[i];
    model.restore(checkpoint);
    const actual = {
      runtime: model.runtime.save(), core: model.core.save(), battle: model.battle.save()
    };
    const problem = difference(actual, checkpoint.scene);
    if (problem) throw new Error('Checkpoint restore: ' + JSON.stringify([i, problem]));
  }

  const first = data.checkpoints[0];
  model.restore(first);
  let dropIndex = first.dropIndex;
  let aimIndex = first.aimIndex;
  function inputs() {
    while (dropIndex < data.drops.length && data.drops[dropIndex].step === model.runtime.step) {
      model.core.state.aimX = data.drops[dropIndex++].aimX;
      model.core.tryDrop();
    }
    while (aimIndex < data.aims.length && data.aims[aimIndex].step <= model.runtime.step) {
      model.core.state.aimX = data.aims[aimIndex++].x;
    }
  }
  inputs();
  let compared = 0;
  while (model.runtime.step < data.endStep) {
    const previous = model.runtime.step;
    model.step();
    if (model.runtime.step === previous) throw new Error('Replay stopped advancing');
    const expected = references.get(model.runtime.step);
    if (expected) {
      const problem = difference({
        runtime: model.runtime.save(), core: model.core.save(), battle: model.battle.save()
      }, expected);
      if (problem) throw new Error('Uncorrected replay: ' + JSON.stringify([model.runtime.step, problem]));
      compared++;
    }
    inputs();
  }
  model.dispose();
  const finalScore = game.state.score;
  const bestStored = localStorage.getItem('danaiwa.best.points.v3');
  const seek = document.getElementById('highlightSeek');
  for (const fraction of [.7, .15, 1, 0, .5]) {
    seek.value = String(Number(seek.max) * fraction);
    seek.dispatchEvent(new Event('input', {bubbles: true}));
    seek.dispatchEvent(new Event('change', {bubbles: true}));
  }
  if (game.state.score !== finalScore ||
      localStorage.getItem('danaiwa.best.points.v3') !== bestStored) {
    throw new Error('Replay changed the real game');
  }
  return {
    seed, interval, fixture, drops: data.drops.length, checkpoints: data.checkpoints.length,
    compared, score: finalScore, steps: data.endStep - data.startStep,
    bytes: JSON.stringify(data).length, sounds: data.sounds.length, effects: data.effects.length
  };
}
"""


def main():
    results = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=str(EDGE), args=["--no-first-run"]
        )
        try:
            for width, height, touch in [(1440, 900, False), (393, 852, True)]:
                page = browser.new_page(
                    viewport={"width": width, "height": height},
                    is_mobile=touch,
                    has_touch=touch,
                    reduced_motion="reduce",
                )
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.route('https://tinywebdb.appinventor.space/**', lambda route: route.fulfill(content_type='application/json', body='{}'))
                page.add_init_script(
                    "window.requestAnimationFrame=()=>0;"
                    "localStorage.setItem('danaiwa.mute.v1','1');"
                )
                page.goto((ROOT / "index.html").as_uri())
                page.get_by_role("button", name="开始防守").click()
                cases = [
                    (1349303770, 24, False),
                    (3067269523, 24, False),
                    (1718957371, 360, False),
                    (1829375041, 24, True),
                ]
                for seed, interval, fixture in cases:
                    result = page.evaluate(CHECK, {"seed": seed, "interval": interval, "fixture": fixture})
                    result["viewport"] = width
                    results.append(result)
                    print(json.dumps(result, ensure_ascii=False), flush=True)
                if errors:
                    raise AssertionError(errors)
                page.close()
        finally:
            browser.close()
    print(f"Passed {len(results)} deterministic replay cases.")


if __name__ == "__main__":
    main()

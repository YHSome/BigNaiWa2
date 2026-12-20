(() => {
  'use strict';

  function createRuntime() {
    let randomState = 1;
    let time = 0;
    let step = 0;
    const math = Object.create(Math);
    math.random = () => {
      randomState = (randomState + 0x6D2B79F5) >>> 0;
      let value = Math.imul(randomState ^ randomState >>> 15, 1 | randomState);
      value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
      return ((value ^ value >>> 14) >>> 0) / 4294967296;
    };
    return {
      math,
      get time() { return time; },
      get step() { return step; },
      reset() {
        randomState = (Math.random() * 4294967296) >>> 0;
        time = 0;
        step = 0;
      },
      advance(dt) { time += dt * 1000; step++; },
      save() { return { randomState, time, step }; },
      restore(value) {
        randomState = value.randomState >>> 0;
        time = value.time;
        step = value.step;
      }
    };
  }

  const runtime = createRuntime();
  runtime.environment = {
    runtime, math: runtime.math,
    performance: { now: () => runtime.time }
  };

  runtime.createSimulator = (script) => {
    const modelRuntime = createRuntime();
    const doc = document.implementation.createHTMLDocument('回放场景');
    doc.body.innerHTML = document.body.innerHTML;
    for (const canvas of doc.querySelectorAll('canvas')) canvas.width = canvas.height = 1;
    for (const dialog of doc.querySelectorAll('dialog')) dialog.removeAttribute('open');
    Object.defineProperty(doc, 'hidden', { get: () => false });
    const motion = { matches: false };
    const world = {
      document: doc,
      SUIKA_PARTS: script?.collisionShapes ?? window.SUIKA_PARTS,
      FRUIT_BLUR: window.FRUIT_BLUR,
      matchMedia: () => motion,
      addEventListener() {},
      ResizeObserver: null,
      console
    };
    const environment = {
      headless: true, window: world, document: doc,
      runtime: modelRuntime, math: modelRuntime.math,
      performance: { now: () => modelRuntime.time },
      storage: { getItem: (key) => key.includes('mute') ? '1' : null, setItem() {} },
      navigator: {}, motion,
      assetBase: window.DanaiwaEndless.assetBase
    };
    const battle = createNaiwaEndless(environment);
    world.DanaiwaEndless = battle;
    const core = createNaiwaGame(environment);
    return {
      runtime: modelRuntime, core, battle,
      restore(checkpoint) {
        modelRuntime.restore(checkpoint.scene.runtime);
        core.restore(checkpoint.scene.core);
        battle.restore(checkpoint.scene.battle, core.state.balls);
      },
      step() { core.update(1 / 60); },
      dispose() { doc.body.replaceChildren(); }
    };
  };

  window.DanaiwaRuntime = runtime;
})();

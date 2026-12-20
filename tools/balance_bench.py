"""Compare rapid random drops with drops after the board comes to rest.
Run from the project root with Python and Playwright installed.
Arguments: number of paired seeds, starting seed, min:sensitivity:max, mobile|desktop.
Example: python tools/balance_bench.py 128 910001 0.35:30:16 mobile
"""
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from statistics import mean, median, stdev
from threading import Thread
from random import Random
from playwright.sync_api import sync_playwright
import json
import os
import sys
import time
import re
import hashlib

root = Path.cwd()
count = int(sys.argv[1]) if len(sys.argv) > 1 else 32
first_seed = int(sys.argv[2]) if len(sys.argv) > 2 else 314159
requested_settings = sys.argv[3].split(',') if len(sys.argv) > 3 else ['0.35:30:16']
settings = []
for requested in requested_settings:
    values = requested.split(':')
    if len(values) == 1:
        values.extend(['0.36', '1.2'])
    elif len(values) == 2:
        values.append('1.2')
    assert len(values) == 3, 'Expected min:sensitivity:max'
    minimum, sensitivity, maximum = map(float, values)
    assert 0 < minimum <= 1 and sensitivity >= 0 and maximum >= 1
    settings.append(':'.join(values))
assert count >= 4, 'Use at least four paired seeds'
profile = sys.argv[4] if len(sys.argv)>4 else 'mobile'
assert profile in ('mobile', 'desktop')
label = '-'.join(settings).replace(':','x') + '-' + profile
out = Path(os.environ['TEMP']) / f'naiwa-rested-{count}-{first_seed}-{label}.json'

class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass

http = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(root)))
Thread(target=http.serve_forever, daemon=True).start()
base_url = f'http://127.0.0.1:{http.server_port}/v2/index.html'

bench = r"""
(() => {
  const g=__DNW__, state=g.state;
  const width=420, height=700, wall=10, dt=1/60;
  const arena=document.querySelector('#letterLine');
  const wave=document.querySelector('#waveLabel');
  const overTitle=document.querySelector('#overTitle');
  const intro=document.querySelector('#introDialog');
  if (intro.open) intro.close();

  function rng(seed) {
    let value=seed|0;
    return () => {
      value = (value + 0x6D2B79F5) | 0;
      let n = Math.imul(value ^ value >>> 15, 1 | value);
      n = n + Math.imul(n ^ n >>> 7, 61 | n) ^ n;
      return ((n ^ n >>> 14) >>> 0) / 4294967296;
    };
  }

  function carefulAim(tier) {
    const r=g.FRUITS[tier].r;
    const boundary=g.shapeOf(tier).rb*r + wall + 0.5;
    const left=boundary, right=width-boundary;
    const clampX=x=>Math.min(right,Math.max(left,x));
    const xValues=[];
    for(let x=left;x<right;x+=12) xValues.push(x);
    xValues.push(right, width/2);
    const balls=state.balls.filter(ball=>!ball.dead);
    for(const b of balls) {
      if(b.tier!==tier) continue;
      xValues.push(clampX(b.x),clampX(b.x-r*.35),clampX(b.x+r*.35));
    }
    let best=width/2, bestQuality=-Infinity;
    for(const x of xValues) {
      let y=height-wall-r, hit=null;
      for(const b of balls) {
        const radius=(r+b.r)*.9;
        const dx=x-b.x;
        if(Math.abs(dx)>=radius) continue;
        const contact=b.y-Math.sqrt(radius*radius-dx*dx);
        if(contact<y){
          y=contact;
          hit=b;
        }
      }
      const top=y-r;
      let quality=y*.19-Math.abs(x-width/2)*.045-Math.max(0,173-top)*2.2;
      if(hit?.tier===tier) {
        quality+=145+tier*9-Math.abs(x-hit.x)*.32;
        if(DanaiwaEndless.markColor(hit)) quality+=22;
        if(state.next===tier+1) quality+=12;
      } else {
        let nearest=Infinity;
        for(const b of balls) {
          if(b.tier!==tier) continue;
          nearest=Math.min(nearest,Math.hypot(b.x-x,b.y-y));
        }
        quality+=Math.max(0,38-nearest*.47);
        if(hit && hit.tier<tier) quality-=Math.min(10,(tier-hit.tier)*1.8);
      }
      if(quality>bestQuality){ bestQuality=quality; best=x; }
    }
    return best;
  }

  window.runBalanceRound=(seed, careful) => {
    const choose=rng(seed^0x51F15E);
    window.__spawnRandom=rng(seed^0x6B8B45);
    window.__powerRandom=rng(seed^0x2CA37A);
    Math.random=rng(seed^0x734921);
    window.__simNow=0;
    g.reset();
    let nextDrop=0, drops=0, terminalStep=0, stableFrames=0;
    let intervalSum=0, lastDropTick=null, longestWait=0, maxDropSpeed=0, maxDropMotion=0, maxDropRotation=0;
    const restPositions=new Map();
    const gap=24;
    const maxSteps=60*1800;
    for(let tick=0;tick<maxSteps&&!state.over;tick++) {
      window.__simNow=tick*1000/60;
      if(tick>=nextDrop && state.ready && (!careful || drops===0 || stableFrames>=15)) {
        const tier=DanaiwaEndless.dropTier(state.pending);
        state.aimX=careful?carefulAim(tier):wall+(width-2*wall)*choose();
        if(careful && drops>0){
          for(const b of state.balls) {
            if(b.dead) continue;
            const anchor=restPositions.get(b);
            if(!anchor || anchor.frames<15) throw new Error('Released before the board settled');
            maxDropMotion=Math.max(maxDropMotion,Math.hypot(b.x-anchor.x,b.y-anchor.y));
            maxDropRotation=Math.max(maxDropRotation,Math.abs(b.angle-anchor.angle)*b.rb);
          }
        }
        const old=state.cooldown;
        g.tryDrop();
        if (!state.ready && state.cooldown!==old) {
          if (lastDropTick !== null) {
            const interval=tick-lastDropTick;
            intervalSum+=interval;
            longestWait=Math.max(longestWait,interval);
          }
          if(careful && drops>0) {
            // Ignore the just-released ball.
            for(const b of state.balls.slice(0,-1)) {
              if(!b.dead) maxDropSpeed=Math.max(maxDropSpeed,Math.hypot(b.vx,b.vy));
            }
          }
          lastDropTick=tick;
          nextDrop=tick+(careful?0:gap);
          stableFrames=0;
          restPositions.clear();
          drops++;
        }
      }
      g.update(dt);
      let settled=state.freeze<=0;
      for(const b of state.balls) {
        if(b.dead) continue;
        const anchor=restPositions.get(b);
        if(!anchor || !b.landed || b.heavyFall ||
           Math.hypot(b.x-anchor.x,b.y-anchor.y)>.15 || Math.abs(b.angle-anchor.angle)*b.rb>.15) {
          restPositions.set(b,{x:b.x,y:b.y,angle:b.angle,frames:0});
          settled=false;
        } else {
          anchor.frames++;
          if(anchor.frames<15) settled=false;
        }
      }
      stableFrames=settled?15:0;
      if(tick%12===0){
        state.particles.length=0;
        state.floats.length=0;
        for(const node of arena.querySelectorAll('.is-deflected, .damage, .shot-flash')) node.remove();
      }
      terminalStep=tick+1;
    }
    return {max_drop_motion:maxDropMotion,max_drop_rotation:maxDropRotation,seed,score:state.score,defeats:state.defeats,wave:Number(wave.textContent.match(/\d+/)[0]),seconds:terminalStep/60,drops,mean_interval:drops>1?intervalSum/(drops-1)/60:0,longest_interval:longestWait/60,max_drop_speed:maxDropSpeed,end:state.over?overTitle.textContent:'cap'};
  };
})();
"""

original_endless = (root/'v2/endless.js').read_text(encoding='utf-8-sig')
original_core = (root/'v1/game.js').read_text(encoding='utf-8-sig')
parts_source=(root/'v2/assets/parts.js').read_text(encoding='utf-8-sig')
parts_data = json.loads(parts_source.split('window.SUIKA_PARTS = ', 1)[1].strip().removesuffix(';'))
expected_shape_counts = [len(shape['parts']) for shape in parts_data]
core = original_core.replace('let r = Math.random(), acc = 0;', 'let r = window.__spawnRandom(), acc = 0;')
assert core != original_core
assert 'const cadenceMinSpeed = ' in original_endless

def run_group(spec):
    kind, worker, seeds = spec
    minimum,sensitivity,maximum=map(float,kind.split(':'))
    content=re.sub(r'const cadenceMinSpeed = [0-9.]+;',f'const cadenceMinSpeed = {minimum};',original_endless)
    content=re.sub(r'const cadenceSensitivity = [0-9.]+;',f'const cadenceSensitivity = {sensitivity};',content).replace('Math.random()', 'window.__powerRandom()')
    content=re.sub(r'const cadenceMaxSpeed = [0-9.]+;',f'const cadenceMaxSpeed = {maximum};',content)
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
            args=['--no-first-run','--disable-background-timer-throttling','--disable-renderer-backgrounding'])
        page=browser.new_page(
            viewport={'width':393,'height':852} if profile=='mobile' else {'width':1280,'height':900},
            is_mobile=profile=='mobile', has_touch=profile=='mobile')
        page.add_init_script("""(() => {
          window.requestAnimationFrame = () => 0;
          window.__simNow=0;
          window.__spawnRandom=Math.random;
          window.__powerRandom=Math.random;
          Object.defineProperty(performance,'now',{value:()=>window.__simNow});
          Object.defineProperty(document,'hidden',{get:()=>false});
          localStorage.setItem('danaiwa.mute.v1','1');
        })();""")
        page.route('**/v2/assets/parts.js', lambda route: route.fulfill(status=200,content_type='text/javascript',body=parts_source))
        page.route('**/v2/session.js', lambda route: route.fulfill(status=200,content_type='text/javascript',body='window.DanaiwaSession = null;'))
        page.route('**/v1/game.js', lambda route: route.fulfill(status=200,content_type='text/javascript',body=core))
        page.route('**/v2/endless.js', lambda route: route.fulfill(status=200,content_type='text/javascript',body=content))
        errs=[]
        page.on('pageerror',lambda error:errs.append(str(error)))
        page.goto(base_url, wait_until='load')
        shape_counts=page.evaluate('Array.from({length:11},(_,i)=>__DNW__.shapeOf(i).parts.length)')
        assert shape_counts == expected_shape_counts, shape_counts
        page.evaluate(bench)
        result=[]
        for offset in range(0,len(seeds),4):
            subset=seeds[offset:offset+4]
            result.extend(page.evaluate("(seeds)=>seeds.map(seed=>[runBalanceRound(seed,false),runBalanceRound(seed,true)])",subset))
            print(f'{kind}/{worker}: {len(result)}/{len(seeds)} seeds',flush=True)
        assert not errs, errs
        browser.close()
    return kind, result

def bootstrap_ci(data, iterations=4000):
    random=Random(1197)
    n=len(data)
    means=sorted(mean(random.choices(data,k=n)) for _ in range(iterations))
    return [means[int(.025*iterations)],means[int(.975*iterations)]]

def describe(runs):
    scores=[r['score'] for r in runs]
    endings={k:sum(r['end']==k for r in runs) for k in sorted({r['end'] for r in runs})}
    return {'n':len(runs),'mean':mean(scores),'median':median(scores),'sd':stdev(scores),'mean_ci':bootstrap_ci(scores),'mean_wave':mean(r['wave'] for r in runs),'median_wave':median(r['wave'] for r in runs),'mean_seconds':mean(r['seconds'] for r in runs),'mean_drops':mean(r['drops'] for r in runs),'mean_interval':mean(r['mean_interval'] for r in runs),'max_interval':max(r['longest_interval'] for r in runs),'max_drop_speed':max(r['max_drop_speed'] for r in runs),'max_drop_motion':max(r['max_drop_motion'] for r in runs),'max_drop_rotation':max(r['max_drop_rotation'] for r in runs),'min':min(scores),'max':max(scores),'ends':endings}

start=time.monotonic()
seeds=list(range(first_seed,first_seed+count))
workers = 4 if len(settings)==1 else 2
jobs=[(str(minimum),i,seeds[i::workers]) for minimum in settings for i in range(workers)]
merged={str(minimum):[] for minimum in settings}
with ThreadPoolExecutor(max_workers=4) as ex:
    for kind, runs in ex.map(run_group,jobs):
        merged[kind].extend(runs)
for rows in merged.values():
    rows.sort(key=lambda row:row[0]['seed'])
summary={}
all_diffs={}
for kind,pairs in merged.items():
    fast=[pair[0] for pair in pairs]
    careful=[pair[1] for pair in pairs]
    diffs=[a['score']-b['score'] for a,b in pairs]
    all_diffs[kind]=diffs
    summary[kind]={'spam':describe(fast),'careful':describe(careful),'difference':mean(diffs),
                   'difference_ci':bootstrap_ci(diffs),'wins':[sum(d>0 for d in diffs),sum(d==0 for d in diffs),sum(d<0 for d in diffs)]}
metadata={
    'profile':profile,
    'seeds':count,
    'first_seed':first_seed,
    'rapid_interval_seconds':0.4,
    'rest_hold_seconds':0.25,
    'rest_translation_limit_pixels':0.15,
    'rest_rotation_edge_limit_pixels':0.15,
    'simulation_limit_seconds':1800,
    'interval_limit_seconds':6,
    'code_hash':hashlib.sha256((original_core+original_endless+parts_source).encode()).hexdigest(),
    'source_settings':{
        name:re.search(r'const '+name+r' = ([0-9.]+);',original_endless).group(1)
        for name in ('cadenceMinSpeed','cadenceMaxSpeed','cadenceSensitivity','cadenceIntervalLimit')
    }
}
out.write_text(json.dumps({'metadata':metadata,'summary':summary,'pairs':merged},ensure_ascii=False,indent=2),encoding='utf8')
print(json.dumps(summary,ensure_ascii=False,indent=2))
print(f'{time.monotonic()-start:.1f}s  {out}',flush=True)
http.shutdown()


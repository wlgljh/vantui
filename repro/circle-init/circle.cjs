// Run against a local VantUI checkout. See the README for dependency versions.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const React = require('react')
const { create, act } = require('react-test-renderer')

const component = 'packages/vantui/src/circle/index.tsx'
const base = 'a5818d35bdf6a0fcd8139c1bfe1c19b54029c267'
const source =
  process.argv[2] === '--baseline'
    ? require('node:child_process').execFileSync(
        'git',
        ['show', base + ':' + component],
        { cwd: __dirname, encoding: 'utf8' },
      )
    : fs.readFileSync(
        process.argv[2] || path.join(__dirname, '../..', component),
        'utf8',
      )
assert.ok(source.trim(), 'Circle source is empty')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
  },
  fileName: 'index.tsx',
})

// A private clock keeps the renderer, scheduler and process timers untouched.
function fixture(env = 'weapp') {
  const timers = new Map()
  let serial = 0
  let now = 0
  const schedule = (fn, ms) => {
    timers.set(++serial, { fn, at: now + ms })
    return serial
  }
  const queries = []
  const scales = []
  const arcs = []
  const legacy = []
  const context = {
    scale: (...args) => scales.push(args),
    arc: (...args) => arcs.push(args),
    clearRect() {},
    beginPath() {},
    stroke() {},
    draw() {},
    setLineWidth() {},
    setLineCap() {},
    setStrokeStyle() {},
    createLinearGradient: () => ({ addColorStop() {} }),
  }
  const node = { getContext: () => context }
  const bounds = { node, width: 80, height: 70 }
  const taro = {
    createSelectorQuery() {
      let selector
      return {
        select(id) {
          selector = id
          return this
        },
        fields(args) {
          assert.deepEqual(args, { node: true, size: true })
          return this
        },
        exec(reply) {
          queries.push({ selector, reply, at: now })
        },
      }
    },
    createCanvasContext(id) {
      legacy.push(id)
      return context
    },
  }
  const modules = {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@tarojs/taro': taro,
    '@tarojs/components': { Canvas: 'canvas', View: 'view' },
    '@tarojs/runtime': { Current: {} },
    '../default-props': { get: () => ({}) },
    '../common/validator': { isObj: (v) => v != null && typeof v === 'object' },
  }
  const exports = {}
  const init = new Function(
    'exports',
    'require',
    'process',
    'setTimeout',
    'clearTimeout',
    outputText,
  )
  init(
    exports,
    (name) => {
      if (!Object.hasOwn(modules, name))
        throw Error('Unexpected module ' + name)
      return modules[name]
    },
    { env: { TARO_ENV: env } },
    schedule,
    (id) => timers.delete(id),
  )

  let ui
  const view = (props = {}) =>
    React.createElement(exports.Circle, {
      value: 30,
      clockwise: false,
      strokeWidth: 12,
      ...props,
    })
  const run = async (fn) => {
    await act(async () => {
      fn()
    })
  }
  async function tick() {
    assert.ok(timers.size > 0, 'no scheduled callback')
    const [id, event] = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
    timers.delete(id)
    now = event.at
    await run(event.fn)
  }
  return {
    timers,
    queries,
    bounds,
    legacy,
    arcs,
    scales,
    tick,
    mount: (props) =>
      run(() => {
        ui = create(view(props))
      }),
    update: (props) => run(() => ui.update(view(props))),
    unmount: () => run(() => ui.unmount()),
    reply: (index, response) => run(() => queries[index].reply(response)),
    async drain() {
      for (let i = 0; timers.size > 0 && i < 128; i++) await tick()
      assert.equal(timers.size, 0, 'the timer queue did not settle')
    },
    checkDrawn(value) {
      assert.deepEqual(scales, [[3, 3]])
      assert.deepEqual([node.width, node.height], [240, 210])
      const arc = arcs.at(-1)
      assert.equal(arc[5], true)
      const end = 3 * Math.PI - (-Math.PI / 2 + (2 * Math.PI * value) / 100)
      assert.ok(Math.abs(arc[4] - end) < 1e-9, 'incorrect final progress')
    },
  }
}

for (const [label, make] of [
  ['valid first result', () => []],
  ['empty array', () => [[]]],
  ['null first result', () => [[null]]],
  ['no result', () => [undefined]],
  ['no node', () => [[{ width: 80, height: 70 }]]],
  ['zero width', (v) => [[{ ...v, width: 0 }]]],
  ['zero height', (v) => [[{ ...v, height: 0 }]]],
  ['missing size', (v) => [[{ node: v.node }]]],
  ['no drawing context', (v) => [[{ ...v, node: { getContext: () => null } }]]],
  ['heavy page', (v) => [[null], [{ ...v, width: 0 }], [{ ...v, height: 0 }]]],
]) {
  test(label + ' followed by a usable canvas', async () => {
    const f = fixture()
    await f.mount()
    const steps = make(f.bounds)
    for (const [i, response] of steps.entries()) {
      await f.tick()
      await f.reply(i, response)
      assert.equal(f.scales.length, 0)
      assert.equal(f.arcs.length, 0)
      assert.equal(f.timers.size, 1)
    }
    await f.tick()
    await f.reply(steps.length, [f.bounds])
    await f.drain()
    assert.equal(f.queries.length, steps.length + 1)
    assert.equal(new Set(f.queries.map((q) => q.selector)).size, 1)
    f.checkDrawn(30)
    await f.unmount()
  })
}

test('later props are used after the delayed measurement', async () => {
  const f = fixture()
  await f.mount()
  await f.tick()
  await f.reply(0, [])
  await f.update({ value: 42.5, color: { '0%': 'blue', '100%': 'red' } })
  await f.tick()
  await f.reply(1, [f.bounds])
  await f.drain()
  f.checkDrawn(42.5)
  await f.unmount()
})

test('unavailable canvas terminates after four lookups', async () => {
  const f = fixture()
  await f.mount()
  for (let i = 0; i < 4; i++) {
    await f.tick()
    await f.reply(i, [null])
  }
  assert.equal(f.timers.size, 0)
  assert.equal(f.queries.length, 4)
  assert.equal(f.arcs.length, 0)
  await f.unmount()
})

for (const phase of [
  'before first timer',
  'pending result',
  'pending retry',
  'animating',
]) {
  test('unmount / ' + phase, async () => {
    const f = fixture()
    await f.mount()
    if (phase !== 'before first timer') await f.tick()
    if (phase === 'pending retry') await f.reply(0, [])
    if (phase === 'animating') await f.reply(0, [f.bounds])
    await f.unmount()
    if (phase === 'pending result') {
      await f.reply(0, [f.bounds])
      assert.equal(f.scales.length, 0)
      assert.equal(f.bounds.node.width, undefined)
    }
    assert.equal(f.timers.size, 0)
  })
}
for (const env of ['h5', 'kwai', 'swan']) {
  test(env + ' keeps its original context path', async () => {
    const f = fixture(env)
    await f.mount()
    await f.drain()
    assert.equal(f.legacy.length, 1)
    assert.equal(f.queries.length, 0)
    assert.ok(f.arcs.length > 0)
    await f.unmount()
  })
  test(env + ' skips initialization after unmount', async () => {
    const f = fixture(env)
    await f.mount()
    await f.unmount()
    await f.drain()
    assert.equal(f.legacy.length, 0)
  })
}

test('each mount has a separate retry budget and only one outstanding query', async () => {
  const f = fixture()
  for (let n = 0; n < 2; n++) {
    await f.mount()
    for (let i = 0; i < 4; i++) {
      await f.tick()
      assert.equal(f.timers.size, 0, 'one outstanding query at a time')
      const index = n * 4 + i
      assert.equal(f.queries[index].at - n * 800, [100, 200, 400, 800][i])
      await f.reply(index, [null])
    }
    assert.equal(f.timers.size, 0)
    await f.unmount()
  }
})

test('empty reply to an old mount cannot start a retry on a new mount', async () => {
  const f = fixture()
  await f.mount()
  await f.tick()
  await f.unmount()
  await f.mount()
  await f.reply(0, [])
  assert.equal(f.timers.size, 1)
  await f.tick()
  await f.reply(1, [f.bounds])
  await f.drain()
  assert.equal(f.queries.length, 2)
  f.checkDrawn(30)
  await f.unmount()
})

// Repeat the draw with @napi-rs/canvas (separate test-only install).
if (process.env.CIRCLE_RASTER !== '0') {
  const { createCanvas } = require('@napi-rs/canvas')
  const report = []
  async function render(progress, misses, clockwise) {
    const f = fixture()
    const target = createCanvas(1, 1)
    await f.mount({
      value: progress,
      layerColor: '#e9e9e9',
      color: '#2f73e7',
      clockwise,
    })
    for (let index = 0; index < misses; index++) {
      await f.tick()
      await f.reply(
        index,
        index === 0 ? [null] : [{ node: target, width: 0, height: 0 }],
      )
      assert.equal(target.width, 1)
    }
    await f.tick()
    await f.reply(misses, [{ node: target, width: 100, height: 100 }])
    await f.drain()
    assert.deepEqual([target.width, target.height], [300, 300])
    const pixels = target.getContext('2d').getImageData(0, 0, 300, 300).data
    let fill = 0,
      track = 0,
      left = 0,
      right = 0
    for (let n = 0; n < pixels.length; n += 4) {
      const [r, g, b, a] = pixels.subarray(n, n + 4)
      if (a < 250) continue
      if (r === 233 && g === 233 && b === 233) track++
      if (r === 47 && g === 115 && b === 231) {
        fill++
        if ((n / 4) % 300 < 150) left++
        else right++
      }
    }
    assert.ok(fill + track > 27000, 'ring visible')
    if (progress === 0) assert.equal(fill, 0)
    if (progress === 100) assert.equal(track, 0)
    // The round end caps add a small visible arc beyond the centre line.
    if (progress > 0 && progress < 100) {
      const fraction = fill / (fill + track)
      assert.ok(
        fraction > progress / 100 - 0.01 && fraction < progress / 100 + 0.05,
      )
    }
    if (progress === 30)
      assert.ok(clockwise ? right > left * 4 : left > right * 4)
    report.push({ progress, misses, clockwise, fill, track, left, right })
    await f.unmount()
    return Buffer.from(pixels)
  }
  for (const progress of [0, 30, 57.5, 100]) {
    for (const clockwise of [true, false]) {
      test(
        'pixel equality after three misses / ' +
          progress +
          '%, clockwise=' +
          clockwise,
        async () => {
          const first = await render(progress, 0, clockwise)
          const delayed = await render(progress, 3, clockwise)
          assert.ok(
            first.equals(delayed),
            'RGBA data should match the successful first lookup',
          )
        },
      )
    }
  }
  if (process.env.CIRCLE_REPORT === '1')
    require('node:test').after(() => {
      console.log('CIRCLE_RASTER_SUMMARY ' + JSON.stringify(report))
    })
}

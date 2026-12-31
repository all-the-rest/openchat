import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT = 'RUN RUNE_DIR=/rune apps/web-rune/build-web.sh --no-html --out ../web/public/rune'
const SIZE = DEFAULT.replace('--no-html', '--size --no-html')

// Derive a disposable recipe from the exact production build. Do not fork the
// recipe, change dependency/tool versions, or change the tracked Dockerfile.
export function sizeRecipe(recipe) {
  const lines = recipe.split('\n')
  if (lines.filter(line => line === DEFAULT).length !== 1) throw new Error('Expected exactly one production Rune build command')
  return lines.map(line => line === DEFAULT ? SIZE : line).join('\n')
}

// Only the matching final RUN step is comparable. Whole Docker invocation
// times also include image export and cacheable prerequisite preparation.
export function runTiming(log, mode) {
  const command = mode === 'default' ? DEFAULT : mode === 'size' ? SIZE : null
  if (!command) throw new Error(`Unknown build mode: ${mode}`)
  const ids = [...new Set(log.split('\n').flatMap(line => {
    const match = line.match(/^#(\d+) \[[^\]]+\] (RUN .+)$/)
    return match?.[2] === command ? [match[1]] : []
  }))]
  if (ids.length !== 1) throw new Error(`Missing unique ${mode} build step`)
  const lines = log.split('\n').filter(line => line.startsWith(`#${ids[0]} `))
  if (lines.some(line => /\bCACHED$/.test(line))) throw new Error(`Cannot measure cached ${mode} build step`)
  const durations = lines.flatMap(line => {
    const match = line.match(/^#\d+ DONE (\d+(?:\.\d+)?)s$/)
    return match ? [Number(match[1])] : []
  })
  if (durations.length !== 1) throw new Error(`Missing unique ${mode} build duration`)
  return { mode, runeBuildStepSeconds: durations[0],
    optionalToolsMissingNotes: lines.filter(line => /note: (wasm-opt|esbuild) not found; skipping/.test(line)),
    note: 'Final Rune RUN wall time including Rust, wasm-bindgen, side modules and worker build; not total Docker build time.' }
}

function median(values) {
  if (values.length !== 3 || values.some(n => !Number.isFinite(n))) throw new Error('Expected three finite independent browser samples')
  return [...values].sort((a, b) => a - b)[1]
}
function onePhase(samples, phase) {
  return {
    mountedMs: median(samples.map(sample => sample[phase].mountedMs)),
    loginVisibleMs: median(samples.map(sample => sample[phase].timestampMs)),
    foregroundTransferBytes: median(samples.map(sample => sample[phase].resources.reduce((n, r) => n + r.transferBytes, 0))),
  }
}
export function compare(root) {
  function load(mode, file) { return JSON.parse(readFileSync(join(root, mode, file), 'utf8')) }
  function run(mode) {
    const assets = load(mode, 'assets.json'), timing = load(mode, 'build.json'), browser = load(mode, 'startup.json')
    const wasm = assets.files.find(file => file.name === 'app_bg.wasm')
    if (!wasm || !assets.mainWasmSections) throw new Error('Missing main WASM inventory')
    return { label: assets.label, node: assets.node, zlib: assets.zlib, browser: browser.browser,
      timing, wasm, sections: assets.mainWasmSections, inventoryTotals: assets.totals,
      cold: onePhase(browser.samples, 'cold'), warm: onePhase(browser.samples, 'warm'),
      settingsVisibleMs: median(browser.samples.map(sample => sample.settingsVisibleMs)) }
  }
  const baseline = run('default'), size = run('size')
  for (const key of ['node', 'zlib', 'browser']) if (baseline[key] !== size[key]) throw new Error(`Runner ${key} differs between variants`)
  const percent = (a, b) => (b - a) / a * 100
  return { baseline, size, sizeChangePercent: Object.fromEntries(['raw', 'gzip6', 'brotli4'].map(key => [key, percent(baseline.wasm[key], size.wasm[key])])),
    buildTimeChangePercent: percent(baseline.timing.runeBuildStepSeconds, size.timing.runeBuildStepSeconds),
    notes: ['Same source, runner and production prerequisite recipe. Only --size differs in final Rune command.',
      'Optional optimizers may be unavailable in the production build image; see missing-tool notes. No dependencies installed solely for one variant.',
      'Browser medians of three synthetic local samples, not a significance test or production latency.',
      'Resource Timing foreground only, not service worker network accounting; raw data sections are not removable asset sizes.'] }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [action, ...args] = process.argv.slice(2)
  if (action === 'derive' && args.length === 2) writeFileSync(args[1], sizeRecipe(readFileSync(args[0], 'utf8')))
  else if (action === 'timing' && args.length === 2) console.log(JSON.stringify(runTiming(readFileSync(args[1], 'utf8'), args[0]), null, 2))
  else if (action === 'compare' && args.length === 1) console.log(JSON.stringify(compare(args[0]), null, 2))
  else throw new Error('Usage: compare-rune-size.mjs derive <recipe> <out> | timing <default|size> <log> | compare <metrics-root>')
}

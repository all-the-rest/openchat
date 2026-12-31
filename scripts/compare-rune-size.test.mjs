import assert from 'node:assert/strict'
import test from 'node:test'
import { sizeRecipe, runTiming } from './compare-rune-size.mjs'

const command = 'RUN RUNE_DIR=/rune apps/web-rune/build-web.sh --no-html --out ../web/public/rune'
const sizeCommand = command.replace('--no-html', '--size --no-html')

test('the temporary recipe differs in exactly the one size preset flag', () => {
  const input = `FROM rust AS rune\nRUN echo fixture\n${command}\nFROM other\n`
  assert.equal(sizeRecipe(input), input.replace(command, sizeCommand))
  assert.throws(() => sizeRecipe('FROM rust\n'), /exactly one/)
  assert.throws(() => sizeRecipe(`${command}\n${command}\n`), /exactly one/)
})

test('compares only a completed uncached matching final build step', () => {
  const baseline = `#10 [rune 9/9] ${command}\n#11 DONE 20.0s\n#10 DONE 367.7s\n`
  assert.equal(runTiming(baseline, 'default').runeBuildStepSeconds, 367.7)
  const size = `#18 [rune 9/9] ${sizeCommand}\n#18 2.3 note: wasm-opt not found; skipping -Oz pass (install binaryen for smaller output)\n#18 DONE 412.5s\n`
  assert.equal(runTiming(size, 'size').runeBuildStepSeconds, 412.5)
  assert.equal(runTiming(size, 'size').optionalToolsMissingNotes.length, 1)
  assert.throws(() => runTiming(baseline.replace('DONE 367.7s', 'CACHED'), 'default'), /cached/)
  assert.throws(() => runTiming(baseline, 'size'), /unique/)
})

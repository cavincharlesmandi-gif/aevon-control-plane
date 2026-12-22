import assert from "node:assert/strict"
import test from "node:test"
import { calculate } from "../lib/agent-calculator.ts"

test("calculator supports basic arithmetic", () => {
  const results = [
    calculate("add", 10, 5),
    calculate("subtract", 10, 5),
    calculate("multiply", 10, 5),
    calculate("divide", 10, 5),
  ]

  assert.deepEqual(results, [15, 5, 50, 2])
  assert.ok(results.every(Number.isFinite))
  assert.deepEqual(JSON.parse(JSON.stringify(results)), results)
})

test("calculator computes the requested school-supplies balance", () => {
  const notebooks = calculate("multiply", 5, 2000)
  const pens = calculate("multiply", 3, 500)
  const total = calculate("add", notebooks, pens)

  assert.equal(calculate("subtract", 20000, total), 8500)
})

test("calculator rejects division by zero", () => {
  assert.throws(() => calculate("divide", 4, 0), /Cannot divide by zero/)
})

test("calculator rejects non-finite operands and results", () => {
  assert.throws(() => calculate("add", Number.NaN, 1), /finite numbers/)
  assert.throws(() => calculate("multiply", Number.MAX_VALUE, 2), /numeric range/)
})

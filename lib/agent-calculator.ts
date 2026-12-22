export type CalculatorOperation = "add" | "subtract" | "multiply" | "divide"

export function calculate(
  operation: CalculatorOperation,
  left: number,
  right: number,
): number {
  if (!Number.isFinite(left) || !Number.isFinite(right)) {
    throw new Error("Calculator operands must be finite numbers.")
  }

  let result: number
  switch (operation) {
    case "add":
      result = left + right
      break
    case "subtract":
      result = left - right
      break
    case "multiply":
      result = left * right
      break
    case "divide":
      if (right === 0) throw new Error("Cannot divide by zero.")
      result = left / right
      break
    default:
      throw new Error("Unsupported calculator operation.")
  }

  if (!Number.isFinite(result)) {
    throw new Error("Calculator result is outside the supported numeric range.")
  }

  return result
}

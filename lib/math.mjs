/**
 * Safe recursive-descent math expression parser and evaluator.
 * Avoids eval/Function so arbitrary code cannot execute.
 */

const CONSTANTS = {
  pi: Math.PI,
  e: Math.E,
};

const FUNCTIONS = {
  sqrt: (x) => {
    if (x < 0) throw new Error('Square root of negative number');
    return Math.sqrt(x);
  },
  abs: Math.abs,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  log: (x) => {
    if (x <= 0) throw new Error('Logarithm argument must be positive');
    return Math.log10(x);
  },
  ln: (x) => {
    if (x <= 0) throw new Error('Natural logarithm argument must be positive');
    return Math.log(x);
  },
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
};

function tokenize(input) {
  const tokens = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let dotCount = 0;
      while (i < input.length && /[0-9.]/.test(input[i])) {
        if (input[i] === '.') dotCount += 1;
        if (dotCount > 1) throw new Error('Invalid number format');
        numStr += input[i];
        i += 1;
      }
      if (numStr === '.') throw new Error('Invalid decimal point');
      tokens.push({ type: 'number', value: Number(numStr) });
      continue;
    }

    if (/[a-zA-Z]/.test(ch)) {
      let ident = '';
      while (i < input.length && /[a-zA-Z0-9_]/.test(input[i])) {
        ident += input[i];
        i += 1;
      }
      tokens.push({ type: 'ident', value: ident.toLowerCase() });
      continue;
    }

    if ('+-*/^%()'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }

    throw new Error(`Unexpected character: ${ch}`);
  }

  return tokens;
}

/**
 * Evaluates a mathematical expression string safely.
 * Returns a finite number or null if the string is not a valid expression.
 */
export function evaluateMathExpression(expr) {
  if (!expr || typeof expr !== 'string') return null;

  let cleaned = expr
    .trim()
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/\*\*/g, '^')
    .replace(/(\d),(\d{3})/g, '$1$2');

  // Support "15% of 200"
  cleaned = cleaned.replace(
    /(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)/gi,
    '($1 / 100) * $2'
  );

  // Convert standalone percentages like "50%" into "(50/100)"
  cleaned = cleaned.replace(/(\d+(?:\.\d+)?)\s*%/g, '($1 / 100)');

  if (!cleaned) return null;

  let tokens;
  try {
    tokens = tokenize(cleaned);
  } catch {
    return null;
  }

  if (tokens.length === 0) return null;

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpression() {
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parsePower();
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/' || peek().value === '%')) {
      const op = consume().value;
      const right = parsePower();
      if ((op === '/' || op === '%') && right === 0) {
        throw new Error('Division by zero');
      }
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  }

  function parsePower() {
    let base = parseUnary();
    if (peek()?.type === 'op' && peek().value === '^') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary() {
    if (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const val = parseUnary();
      return op === '-' ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end of expression');

    if (tok.type === 'number') {
      consume();
      return tok.value;
    }

    if (tok.type === 'ident') {
      consume();
      if (tok.value in CONSTANTS && peek()?.value !== '(') {
        return CONSTANTS[tok.value];
      }
      if (tok.value in FUNCTIONS && peek()?.type === 'op' && peek().value === '(') {
        consume();
        const arg = parseExpression();
        if (peek()?.type !== 'op' || peek().value !== ')') {
          throw new Error('Missing closing parenthesis');
        }
        consume();
        return FUNCTIONS[tok.value](arg);
      }
      throw new Error(`Unknown identifier: ${tok.value}`);
    }

    if (tok.type === 'op' && tok.value === '(') {
      consume();
      const val = parseExpression();
      if (peek()?.type !== 'op' || peek().value !== ')') {
        throw new Error('Missing closing parenthesis');
      }
      consume();
      return val;
    }

    throw new Error('Invalid syntax');
  }

  try {
    const result = parseExpression();
    if (pos !== tokens.length || !Number.isFinite(result)) {
      return null;
    }
    return Number(result.toPrecision(12));
  } catch {
    return null;
  }
}

/**
 * Extracts a likely math expression from a natural language prompt.
 */
export function tryAnswerMath(prompt) {
  const trimmed = prompt.trim();
  const stripped = trimmed
    .replace(/^(what is|what's|calculate|compute|solve|evaluate|find)\s+/i, '')
    .replace(/[?=]+$/g, '')
    .trim();

  // Require at least one operator, percent, or function call so plain numbers/years aren't echoed as math
  const hasMathSignal = /[+\-*/^%×÷()]|\b(sqrt|sin|cos|tan|log|ln|abs|round|floor|ceil)\s*\(/i.test(stripped);
  if (!hasMathSignal) return null;

  const value = evaluateMathExpression(stripped);
  if (value === null) return null;

  return `**Result:** \`${value}\`\n\nExpression evaluated: \`${stripped} = ${value}\``;
}

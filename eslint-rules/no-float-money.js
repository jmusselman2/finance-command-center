// @ts-check
/**
 * money/no-float-money
 *
 * Blocks floating-point money math outside src/shared/money:
 *   1. Arithmetic operators (+ - * / % **, compound assignment, unary minus, ++/--) where
 *      either operand is typed `Cents` (needs type information).
 *   2. parseFloat() anywhere: money is parsed with parseMoney(), quantities with decimal.js.
 *   3. `.toFixed()` on a Cents value.
 *   4. Dollar conversions by a literal 100 (`x / 100`, `x * 100`) — use cents()/formatMoney().
 */

const ARITHMETIC = new Set(['+', '-', '*', '/', '%', '**']);
const ASSIGNMENT = new Set(['+=', '-=', '*=', '/=', '%=', '**=']);

/** @param {import('typescript').Type} type */
function isCentsType(type, checker) {
  if (!type) return false;
  if (type.aliasSymbol && type.aliasSymbol.getName() === 'Cents') return true;
  if (type.isUnion && type.isUnion()) return type.types.some((t) => isCentsType(t, checker));
  const text = checker.typeToString(type);
  return text === 'Cents' || /\bCents\b/u.test(text) && !/=>/u.test(text) && !/\{/u.test(text);
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow floating-point arithmetic on money values' },
    schema: [],
    messages: {
      arithmetic:
        'Raw "{{op}}" on a Cents value. Use addCents/subCents/negCents/sumCents/multiplyCents (src/shared/money) or src/shared/finance.',
      parseFloat: 'parseFloat() is not allowed: parse money with parseMoney(), decimals with decimal.js in src/shared/finance.',
      toFixed: '.toFixed() on money is not allowed: use formatMoney().',
      dollarLiteral: 'Converting by a literal 100 looks like dollar/cent math. Use cents(), parseMoney() or formatMoney().',
    },
  },
  create(context) {
    const filename = context.filename.replaceAll('\\', '/');
    if (filename.includes('/src/shared/money/')) return {};
    const services = context.sourceCode.parserServices;
    const hasTypes = Boolean(services && services.program && services.esTreeNodeToTSNodeMap);
    const checker = hasTypes ? services.program.getTypeChecker() : null;

    /** @param {import('estree').Node} node */
    const isCents = (node) => {
      if (!hasTypes || !checker) return false;
      const tsNode = services.esTreeNodeToTSNodeMap.get(node);
      if (!tsNode) return false;
      return isCentsType(checker.getTypeAtLocation(tsNode), checker);
    };

    /** @param {import('estree').Node} node */
    const isLiteral100 = (node) => node.type === 'Literal' && node.value === 100;

    return {
      BinaryExpression(node) {
        if (!ARITHMETIC.has(node.operator)) return;
        if (node.left.type === 'PrivateIdentifier') return;
        if (isCents(node.left) || isCents(node.right)) {
          context.report({ node, messageId: 'arithmetic', data: { op: node.operator } });
          return;
        }
        if ((node.operator === '/' || node.operator === '*') && (isLiteral100(node.right) || isLiteral100(node.left))) {
          context.report({ node, messageId: 'dollarLiteral' });
        }
      },
      AssignmentExpression(node) {
        if (!ASSIGNMENT.has(node.operator)) return;
        if (isCents(node.left) || isCents(node.right)) {
          context.report({ node, messageId: 'arithmetic', data: { op: node.operator } });
        }
      },
      UnaryExpression(node) {
        if (node.operator === '-' && isCents(node.argument)) {
          context.report({ node, messageId: 'arithmetic', data: { op: 'unary -' } });
        }
      },
      UpdateExpression(node) {
        if (isCents(node.argument)) {
          context.report({ node, messageId: 'arithmetic', data: { op: node.operator } });
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        if (
          (callee.type === 'Identifier' && callee.name === 'parseFloat') ||
          (callee.type === 'MemberExpression' &&
            callee.property.type === 'Identifier' &&
            callee.property.name === 'parseFloat')
        ) {
          context.report({ node, messageId: 'parseFloat' });
          return;
        }
        if (
          callee.type === 'MemberExpression' &&
          callee.property.type === 'Identifier' &&
          callee.property.name === 'toFixed' &&
          isCents(callee.object)
        ) {
          context.report({ node, messageId: 'toFixed' });
        }
      },
    };
  },
};

export default rule;

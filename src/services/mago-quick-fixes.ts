import './syntax-php-environment';
import {
  Engine, type Assign, type Call, type Expression, type ExpressionStatement,
  type Function as PhpFunction, type Node, type Return, type Variable,
} from 'php-parser';
import type { DiagnosticFix } from './syntax';

const SUPERGLOBALS = new Set([
  'this', 'GLOBALS', '_SERVER', '_GET', '_POST', '_FILES', '_COOKIE', '_SESSION', '_REQUEST', '_ENV',
]);

function isNode(value: unknown): value is Node {
  return value !== null && typeof value === 'object' && 'kind' in value;
}

function isSimpleExpression(expression: Expression): boolean {
  if (['boolean', 'nullkeyword', 'number', 'string'].includes(expression.kind)) return true;
  if (expression.kind !== 'call') return false;
  const call = expression as Call;
  return call.what.kind === 'name' && call.arguments.length === 0;
}

export function magoInlineReturnFixes(source: string): Map<string, DiagnosticFix> {
  const fixes = new Map<string, DiagnosticFix>();
  const parser = new Engine({ parser: { version: 805 }, ast: { withPositions: true } });
  let program: Node;
  try {
    program = parser.parseCode(source, 'editor.php');
  } catch (error) {
    if (error instanceof SyntaxError) return fixes;
    throw error;
  }

  const nodes = [program];
  for (let node = nodes.pop(); node; node = nodes.pop()) {
    for (const value of Object.values(node)) {
      if (isNode(value)) nodes.push(value);
      else if (Array.isArray(value)) {
        for (const child of value) if (isNode(child)) nodes.push(child);
      }
    }

    if (node.kind !== 'function' && node.kind !== 'method') continue;
    const fn = node as PhpFunction;
    // Restrict the fix to a fresh local in a straight-line function body.
    if (fn.byref || fn.body?.children.length !== 2) continue;
    const [first, second] = fn.body.children;
    if (first.kind !== 'expressionstatement' || second.kind !== 'return' || !first.loc || !second.loc) continue;
    const { expression } = first as ExpressionStatement;
    const returned = (second as Return).expr;
    if (expression.kind !== 'assign' || returned?.kind !== 'variable') continue;
    const { left, right, operator } = expression as Assign;
    if (operator !== '=' || left.kind !== 'variable' || !isSimpleExpression(right)) continue;
    const { name, curly } = left as Variable;
    if (typeof name !== 'string' || curly || name !== (returned as Variable).name || SUPERGLOBALS.has(name)) continue;
    if (fn.arguments.some(({ name: parameter }) => name === (typeof parameter === 'string' ? parameter : parameter.name))) continue;

    const from = first.loc.start.offset;
    const assignmentEnd = first.loc.end.offset;
    const returnStart = second.loc.start.offset;
    const to = second.loc.end.offset;
    const assignment = source.slice(from, assignmentEnd);
    const prefix = /^\$[\w\u0080-\uFFFF]+[ \t]*=[ \t]*/u.exec(assignment)?.[0];
    if (!prefix || !/^\s*$/u.test(source.slice(assignmentEnd, returnStart))) continue;
    if (!returned.loc || !/^return\s+$/i.test(source.slice(returnStart, returned.loc.start.offset))
      || source.slice(returned.loc.end.offset, to).trim() !== ';') continue;
    fixes.set(`${from}:${assignmentEnd}:${returnStart}:${to}`, {
      title: 'Return the expression directly',
      edits: [{ from, to, insert: `return ${assignment.slice(prefix.length)}` }],
    });
  }
  return fixes;
}

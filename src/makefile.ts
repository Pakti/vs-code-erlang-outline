import { buildStructure, SourceSymbol, StructureNode } from './structure';

// Correspond to VS Code SymbolKind.Namespace, Variable and Event.
const namespace = 2, variable = 12, target = 23;
const assignment = /^(?:(?:override|export|private)\s+)*([^\s:=#]+?)\s*(?::{1,3}=|[+?!]?=)/;
const define = /^(?:(?:override|export|private)\s+)*define\s+([^\s:=#]+)/;

// Keep offsets into the original buffer, including CRLF and continuation lines.
function* lines(source: string) {
  let start = 0;
  while (start < source.length) {
    let end = start;
    do {
      const newline = source.indexOf('\n', end);
      end = newline < 0 ? source.length : newline + 1;
    } while (end < source.length && source[end - (source[end - 2] === '\r' ? 3 : 2)] === '\\');
    const text = source.slice(start, end).replace(/\\\r?\n/g, match => ' '.repeat(match.length));
    yield { start, end, text };
    start = end;
  }
}

// Ignore separators inside references such as $(src:%.c=%.o).
function ruleNames(text: string): Array<{ name: string; index: number }> {
  const names = [];
  const stack: string[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (c === '$' && (text[i + 1] === '(' || text[i + 1] === '{')) {
      stack.push(text[++i] === '(' ? ')' : '}');
    } else if (stack.length) {
      if (c === stack.at(-1)) stack.pop();
    } else if (c === '=' || c === '#' || c === ';') return [];
    else if (c === ':' || /\s/.test(c)) {
      if (i > from) names.push({ name: text.slice(from, i), index: from });
      if (c === ':') return text.startsWith(':=', i) || text.startsWith('::=', i) ? [] : names;
      from = i + 1;
    }
  }
  return [];
}

export function makefileOutline(uri: string, source: string): StructureNode[] {
  const variables: SourceSymbol[] = [];
  const targets: SourceSymbol[] = [];
  let depth = 0;
  // Undefined permits ?=, while an explicit empty value restores tab recipes.
  let prefix: string | undefined;
  let recipe: SourceSymbol | undefined;
  for (const { start, end, text } of lines(source)) {
    if (depth) {
      variables[variables.length - 1].end = end;
      if (!text.startsWith(prefix || '\t')) {
        if (define.test(text)) depth++;
        else if (/^\s*endef\b/.test(text)) depth--;
      }
      continue;
    }
    if (recipe && text.startsWith(prefix || '\t')) {
      recipe.end = end;
      continue;
    }
    if (/^\s*(?:#|$)/.test(text)) continue;
    const body = text.trimStart();
    // Make conditionals may surround commands belonging to the same rule.
    if (/^(?:ifeq|ifneq|ifdef|ifndef|else|endif)(?:\s|$)/.test(body)) continue;
    recipe = undefined;
    const block = define.exec(body);
    const match = block ?? assignment.exec(body);
    function symbol(name: string, index: number, kind: number): SourceSymbol {
      const anchor = start + index;
      return { name, kind, anchor, start, end, navigationStart: anchor, navigationEnd: anchor + name.length, children: [] };
    }
    if (match) {
      variables.push(symbol(match[1], text.length - body.length + match[0].lastIndexOf(match[1]), variable));
      if (block) depth++;
      else if (match[1] === '.RECIPEPREFIX') {
        const value = body.slice(match[0].length).trimStart();
        const operator = match[0].slice(-2);
        if (operator === '!=' || (operator === '?=' && prefix !== undefined)
            || (operator === '+=' && prefix)) continue;
        if (value.startsWith('\\#')) prefix = '#';
        else if (!value.startsWith('$')) prefix = value.startsWith('#') ? '' : value.charAt(0);
      }
      continue;
    }
    if (text !== body) continue;
    if (/^(?:-?include|sinclude|vpath)\s/.test(body)) continue;
    const names = ruleNames(text);
    const last = names.at(-1);
    if (last) {
      const colon = text.indexOf(':', last.index + last.name.length);
      const tail = text.slice(colon + 1).trimStart();
      const scoped = assignment.exec(tail);
      if (scoped) {
        const index = text.length - tail.length + scoped[0].lastIndexOf(scoped[1]);
        const item = symbol(scoped[1], index, variable);
        item.start = index;
        variables.push(item);
      }
    }
    for (const { name, index } of names) {
      if (name === '.PHONY' || name === '&') continue;
      const item = symbol(name, index, target);
      item.start = item.anchor;
      if (recipe) recipe.end = item.anchor;
      targets.push(item);
      recipe = item;
    }
  }
  // Negative anchors order the non-navigable groups before source positions.
  function group(name: string, anchor: number, children: SourceSymbol[]): SourceSymbol {
    return { name, kind: namespace, start: 0, end: 0, anchor,
      navigationStart: 0, navigationEnd: 0, children };
  }
  const groups = [
    group('Variables', -2, variables),
    group('Targets', -1, targets),
  ].filter(item => item.children.length);
  const roots = buildStructure(uri, groups, []);
  for (const root of roots) root.expandedByDefault = root.symbol?.children === targets;
  return roots;
}

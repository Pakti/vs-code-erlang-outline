import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { makefileOutline } from '../src/makefile';
import { currentNode } from '../src/structure';

test('groups assignments before rules and preserves exact navigation offsets', () => {
  const source = ['all: app', 'export CC := gcc', 'FLAGS += -Wall \\', '  extra: ignored',
    'CC ?= clang', 'REV != git describe', 'X = value', '.PHONY: all clean', 'clean:',
    '\tX=ignored', '\techo fake:'].join('\r\n');
  const roots = makefileOutline('file:///Makefile', source);
  assert.deepEqual(roots.map(n => n.label), ['Variables', 'Targets']);
  assert.deepEqual(roots[1].children.map(n => n.label), ['all', 'clean']);
  assert.deepEqual(roots[0].children.map(n => n.label), ['CC', 'FLAGS', 'CC', 'REV', 'X']);
  assert.equal(roots[0].expandedByDefault, false);
  assert.equal(roots[1].expandedByDefault, true);
  for (const root of roots) for (const node of root.children) {
    assert.equal(node.parent, root);
    assert.equal(source.slice(node.navigationStart, node.navigationEnd), node.label);
    assert.equal(currentNode(roots, node.anchor), node);
  }
  assert.equal(currentNode(roots, source.indexOf('extra')), roots[0].children[1]);
  assert.equal(currentNode(roots, source.indexOf('echo')), roots[1].children[1]);
});

test('ignores declarations in nested definitions and handles patterns and shared rules', () => {
  const source = ['override define BODY', 'define inner', 'fake:', 'endef', 'X=1', 'endef',
    '# comment:', 'a b:: deps', '%.o: %.c', '$(src:%.c=%.o): header'].join('\n');
  const roots = makefileOutline('make', source);
  assert.deepEqual(roots.map(n => n.label), ['Variables', 'Targets']);
  assert.deepEqual(roots[1].children.map(n => n.label), ['a', 'b', '%.o', '$(src:%.c=%.o)']);
  assert.deepEqual(roots[0].children.map(n => n.label), ['BODY']);
  assert.equal(currentNode(roots, source.indexOf('fake')), roots[0].children[0]);
});

test('omits empty groups and skips phony metadata', () => {
  const onlyTargets = makefileOutline('make', '# note\n.PHONY: vsix\nvsix:\n\tnpm ci');
  assert.deepEqual(onlyTargets.map(n => n.label), ['Targets']);
  assert.deepEqual(onlyTargets[0].children.map(n => n.label), ['vsix']);
  assert.equal(onlyTargets[0].expandedByDefault, true);
  assert.deepEqual(makefileOutline('make', 'X=1').map(n => n.label), ['Variables']);
  assert.deepEqual(makefileOutline('make', ''), []);
});

test('includes target-specific assignments and variable names with punctuation', () => {
  const roots = makefileOutline('make', 'release: private CFLAGS += -O2\nC++FLAGS:= -Wall');
  assert.deepEqual(roots[0].children.map(n => n.label), ['CFLAGS', 'C++FLAGS']);
  assert.equal(roots[1].children[0].label, 'release');
});

test('tracks recipe prefix changes, continuations and an explicit reset', () => {
  const source = ['.RECIPEPREFIX = _', 'build:', '_echo label: value', '_FAKE=1',
    '_echo more \\', 'fake: continued', '.RECIPEPREFIX := >suffix', 'clean:',
    '>echo https://example.org', '>X=2', '.RECIPEPREFIX = # reset', 'test:',
    '\tNOT_A_VAR=3', '_real:', '\techo done'].join('\r\n');
  const roots = makefileOutline('make', source);
  assert.deepEqual(roots.map(n => n.label), ['Variables', 'Targets']);
  assert.deepEqual(roots[1].children.map(n => n.label), ['build', 'clean', 'test', '_real']);
  assert.deepEqual(roots[0].children.map(n => n.label), Array(3).fill('.RECIPEPREFIX'));
  assert.equal(currentNode(roots, source.indexOf('fake:')), roots[1].children[0]);
  assert.equal(currentNode(roots, source.indexOf('https')), roots[1].children[1]);
  assert.equal(currentNode(roots, source.indexOf('NOT_A_VAR')), roots[1].children[2]);
});

test('requires column one for rule headers but allows indented assignments', () => {
  const source = '  VAR = value\n  ignored: dep\n\tignored: dep\none two: dep\n';
  const roots = makefileOutline('make', source);
  assert.deepEqual(roots.map(n => n.label), ['Variables', 'Targets']);
  assert.deepEqual(roots[1].children.map(n => n.label), ['one', 'two']);
  assert.equal(roots[0].children[0].label, 'VAR');
});

test('keeps recipe context across conditional directives and respects conditional assignment', () => {
  const source = '.RECIPEPREFIX ?= _\n.RECIPEPREFIX ?= >\nall:\nifdef DEBUG\n_echo debug:\nendif\n_X=1';
  const roots = makefileOutline('make', source);
  assert.deepEqual(roots.map(n => n.label), ['Variables', 'Targets']);
  assert.deepEqual(roots[1].children.map(n => n.label), ['all']);
  assert.equal(roots[0].children.length, 2);
});

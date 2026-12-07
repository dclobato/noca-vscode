const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

test('NOCA sidebar includes registered commands and groups', () => {
  const fake = {
    TreeItem: class { constructor(label, collapsibleState) { this.label = label; this.collapsibleState = collapsibleState; } },
    TreeItemCollapsibleState: { Expanded: 2, None: 0 },
    ThemeIcon: class { constructor(id) { this.id = id; } }
  };
  const load = Module._load;
  let ArenaMenu;
  try {
    Module._load = function(name, ...args) { return name === 'vscode' ? fake : load.call(this, name, ...args); };
    ({ ArenaMenu } = require('../out/arena-menu'));
  } finally { Module._load = load; }
  const provider = new ArenaMenu();
  const groups = provider.getChildren();
  assert.deepEqual(groups.map(g => g.label), ['Arena', 'Workspace', 'Connection']);
  const commands = new Set(require('../package.json').contributes.commands.map(c => c.command));
  const actions = groups.flatMap(group => provider.getChildren(group)).map(item => provider.getTreeItem(item));
  for (const action of actions) { assert.ok(commands.has(action.command.command)); }
  assert.ok(actions.some(action => action.command.command === 'nocaArena.submitSolution'));
  assert.ok(actions.some(action => action.command.command === 'nocaArena.problems'));
  assert.ok(actions.some(action => action.command.command === 'nocaArena.lookupSubmission'));
  assert.ok(actions.some(action => action.command.command === 'nocaArena.retrieveSubmissionSource'));
  assert.ok(actions.some(action => action.command.command === 'nocaArena.openSubmission'));
  assert.ok(actions.some(action => action.command.command === 'nocaArena.savedSubmissions'));
  assert.ok(actions.some(action => action.command.command === 'nocaArena.ranking'));
  assert.ok(actions.some(action => action.command.command === 'nocaArena.badges'));
  assert.ok(actions.some(action => action.command.command === 'nocaArena.openEditorial'));
});

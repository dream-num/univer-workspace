import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerApiTool } from '../lib/api-tool.js';

test('original Univer API tool supports kinds and renders compact Facade reference text', async () => {
  let definition;
  registerApiTool({ tools: { register(value) { definition = value; return () => {}; } } });
  const showArgs = { action: 'show', queries: ['FRange.setValue'] };
  const result = await definition.execute(showArgs);
  assert.equal(result.ok, true);
  assert.equal(result.operation, 'api');
  assert.equal(result.result[0].status, 'found');
  const renderedShow = definition.output.render(showArgs, result)[0].text;
  assert.match(renderedShow, /declare class FRange/);
  assert.match(renderedShow, /setValue/);
  assert.ok(!renderedShow.trimStart().startsWith('{'));

  const classArgs = { action: 'show', queries: ['FRange'] };
  const classResult = await definition.execute(classArgs);
  const renderedClass = definition.output.render(classArgs, classResult)[0].text;
  assert.ok(renderedClass.length < 15_000);
  assert.match(renderedClass, /univer_api\(action: "show", queries: \["FRange\.<member>"\]\)/);

  const findArgs = { action: 'find', queries: ['FRange'], unit: 'sheet', kinds: ['class'] };
  const findResult = await definition.execute(findArgs);
  const renderedFind = definition.output.render(findArgs, findResult)[0].text;
  assert.match(renderedFind, /\[class\] class FRange/);

  const legacy = { ok: true, operation: 'api', result: [{ status: 'found', kind: 'class', query: 'FRange' }] };
  assert.equal(definition.output.render(classArgs, legacy)[0].text, JSON.stringify(legacy));

  await assert.rejects(definition.execute({ action: 'find', queries: [] }), /non-empty query/);
  await assert.rejects(definition.execute({ action: 'find', queries: ['FRange'], kinds: ['nope'] }), /supported symbol kinds/);
});

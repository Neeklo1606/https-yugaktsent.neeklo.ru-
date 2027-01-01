// node --test deploy/yugaktsent/scripts/enable-trendagent-feeds.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseArgs, selectFeeds } from "./enable-trendagent-feeds.mjs";

const links = [
  { id: 3, provider: "trendagent", isEnabled: false, name: "TrendAgent · Анапа · Б", blockName: "Б" },
  { id: 1, provider: "trendagent", isEnabled: false, name: "TrendAgent · Краснодар · А", blockName: "А" },
  { id: 2, provider: "profitbase", isEnabled: false, name: "Застройщик", blockName: "В" },
  { id: 4, provider: "trendagent", isEnabled: true, name: "TrendAgent · Анапа · Г", blockName: "Г" },
];
const ids = (argv) => selectFeeds(links, parseArgs(argv)).map((l) => l.id);

test("по умолчанию — только выключенные TrendAgent, без записи", () => {
  assert.deepEqual(ids([]), [1, 3]);
  assert.equal(parseArgs([]).apply, false);
});
test("город, лимит, исключения и выключение", () => {
  assert.deepEqual(ids(["--city=анапа"]), [3]);
  assert.deepEqual(ids(["--limit=1"]), [1]);
  assert.deepEqual(ids(["--skip=а"]), [3]);
  assert.deepEqual(ids(["--disable"]), [4]);
});
test("опечатка в параметре не превращается в «включить всё»", () => {
  assert.throws(() => parseArgs(["--cty=Анапа", "--apply"]));
  assert.throws(() => parseArgs(["--limit=0"]));
});

/* Run after npm run build. No SolarEdge login or network required. */
const assert = require("node:assert/strict");
const test = require("node:test");
const { SolarEdgeCustomAnalysisScraperService: Service } =
  require("../dist/services/solaredge-custom-analysis-service/solaredge-custom-analysis-service");

test("rolling UTC windows, backfill, and node status", async (t) => {
  const proto = Service.prototype;
  const calls = [];
  t.mock.method(Date, "now", () => Date.parse("2026-12-27T00:17:29Z"));
  t.mock.method(proto, "getMeasurementsForRange", async (...args) => {
    calls.push(args.slice(-2));
    return [];
  });
  const service = Object.create(proto);
  const query = (hours, resolution = "FIVE_MINUTES", start, end) =>
    service.getMeasurements([{}], resolution, false, start, end, hours);

  await query(1);
  assert.deepEqual(calls.pop(), ["2026-12-26T23:15:00.000Z", "2026-12-27T00:15:00.000Z"]);
  await query(48, "HOUR");
  assert.deepEqual(calls.pop(), ["2026-12-25T00:00:00.000Z", "2026-12-27T00:00:00.000Z"]);
  await query(336, "DAY");
  assert.deepEqual(calls.pop(), ["2026-12-13T00:00:00.000Z", "2026-12-27T00:00:00.000Z"]);
  for (const invalid of [0, -1, 0.5, 25, 360, NaN]) await assert.rejects(query(invalid));
  await assert.rejects(query(1, "DAY"));
  await query(1, "FIVE_MINUTES", "2026-12-01", "2026-12-15");
  assert.deepEqual(calls.splice(0), [
    ["2026-12-01T00:00:00.000Z", "2026-12-14T23:59:59.999Z"],
    ["2026-12-15T00:00:00.000Z", "2026-12-15T23:59:59.999Z"],
  ]);

  let Node, input, status;
  require("../dist/nodes/solaredge-custom-analysis-scraper")({
    nodes: { registerType: (_, ctor) => { Node = ctor; }, createNode() {} },
  });
  const node = {
    credentials: {}, on: (_, cb) => { input = cb; },
    status: value => { status = value; }, warn() {},
  };
  t.mock.method(proto, "login", async () => {});
  t.mock.method(proto, "getTree", async () => ({}));
  t.mock.method(proto, "extractItemsFromTreeByItemType", () => []);
  t.mock.method(proto, "createMeasurementRequestData", () => [{}]);
  Node.call(node, { siteId: "1", selectedItemTypes: ["OPTIMIZER"], selectedOptimizerParameters: ["output_power"] });
  await input({}, () => {}, () => {});
  assert.equal(status.fill, "yellow");
  assert.match(status.text, /0 records .*\d\d:\d\d:\d\d/);
  assert.equal(calls.pop()[0], "2026-12-26T23:15:00.000Z");
  t.mock.method(proto, "login", async () => { throw Error("offline"); });
  await input({}, () => {}, () => {});
  assert.equal(status.fill, "red");
  assert.match(status.text, /Error .*\d\d:\d\d:\d\d/);
});

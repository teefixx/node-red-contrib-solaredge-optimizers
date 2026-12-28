const { test } = require("node:test");
const assert = require("node:assert/strict");
const { InfluxDbUtils } = require("../dist/services/influxdb-utils.service");
const format = (...records) =>
  InfluxDbUtils.formatMeasurementsForInfluxDb3(records, "SolarEdgeOptimizer");
const record = (itemType, deviceName, id, measurementType, measurement) => ({
  device: { itemType, id, identifier: "NEVER_USE" },
  deviceName, measurementType, measurements: [{ measurement, time: new Date(1798342800000).toISOString() }],
});
test("match existing inverter schema with zero power", () => {
  const result = format(record("INVERTER", "Inverter 1", "7E1D34DC-AB", "power", 0));
  assert.equal(result.payload, 'SolarEdgeOptimizer,description=Inverter\\ 1,serialNumber=7E1D34DC-AB power=0,type="INVERTER" 1798342800000000000');
  assert.equal(result.source, "Optimizers");
  assert.deepEqual(result.debug, { input: 1, output: 1, sample: [result.payload] });
});
test("panel names, grouped fields, escaping and string without serial number", () => {
  const panel = (key, value) => record("OPTIMIZER", "Optimizer 1.0.1", "A=B", key, value);
  const result = format(panel("output_power", 0), panel("output_voltage", 32.5),
    panel("temperature", 12), record("STRING", "A,B", "123", "power", 2));
  assert.equal(result.payload, 'SolarEdgeOptimizer,description=Panel\\ 1.0.01,serialNumber=A\\=B output_power=0,output_voltage=32.5,temperature=12,type="OPTIMIZER" 1798342800000000000\nSolarEdgeOptimizer,description=A\\,B power=2,type="STRING" 1798342800000000000');
});
test("no substitute serial numbers, unsupported types or empty points", () => {
  for (const id of ["0", "", undefined]) {
    assert.doesNotMatch(format(record("INVERTER", "A", id, "power", 1)).payload, /serialNumber/);
  }
  assert.equal(format(record("UNKNOWN", "A", "1", "power", 1),
    record("STRING", "B", "2", "power", Infinity),
    record("OPTIMIZER", "C", "3", "temperature", null)).debug.output, 0);
});
test("empty InfluxDB3 result completes without sending a message", async (t) => {
  const { SolarEdgeCustomAnalysisScraperService: Service } =
    require("../dist/services/solaredge-custom-analysis-service/solaredge-custom-analysis-service");
  t.mock.method(Service.prototype, "login", async () => {});
  t.mock.method(Service.prototype, "getTree", async () => ({}));
  let Node, input, status, completed = 0;
  require("../dist/nodes/solaredge-custom-analysis-scraper")({
    nodes: { registerType: (_, ctor) => { Node = ctor; }, createNode() {} },
  });
  const node = {
    credentials: {}, on: (_, cb) => { input = cb; },
    status: value => { status = value; }, warn() {},
  };
  Node.call(node, { siteId: "1", formatForInfluxDb: true, influxDbMeasurement: "SolarEdgeOptimizer" });
  await input({}, () => assert.fail("unexpected send"), err => {
    assert.ifError(err);
    completed++;
  });
  assert.equal(completed, 1);
  assert.equal(status.fill, "yellow");
  assert.equal(status.text, "Select at least one parameter");
});
test("keep native names for additional selected inverter parameters", () => {
  const keys = ["power", "active_power", "ac_voltage_l1", "energy_since_last_telemetry"];
  const result = format(...keys.map((key, i) => record("INVERTER", "Inverter 1", "ABC", key, i)));
  assert.equal(result.payload.split("ABC ")[1].split(" ")[0],
    'power=0,active_power=1,ac_voltage_l1=2,energy_since_last_telemetry=3,type="INVERTER"');
});

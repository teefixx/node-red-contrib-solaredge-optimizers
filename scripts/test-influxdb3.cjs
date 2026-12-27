const { test } = require("node:test");
const assert = require("node:assert/strict");
const { InfluxDbUtils } = require("../dist/services/influxdb-utils.service");
const format = (records, name = "SolarEdgeOptimizer") =>
  InfluxDbUtils.formatMeasurementsForInfluxDb3(records, name);
const record = (measurementType, measurement, time = "2026-01-01T01:00:00.123+01:00") => ({
  device: { itemType: "OPTIMIZER", id: "1", identifier: "A=B" },
  deviceName: "Panel 1,West", measurementType, measurements: [{ measurement, time }],
});
test("group fields, escape names, retain source timestamps and zero", () => {
  const tags = "Solar\\ Edge\\,PV,itemType=OPTIMIZER,deviceName=Panel\\ 1\\,West,deviceId=1,identifier=A\\=B ";
  assert.equal(format([record("output power", 0), record("voltage", 32.5),
    record("output power", 8, "2026-01-01T00:05:00Z")], "Solar Edge,PV"),
    tags + "output\\ power=0,voltage=32.5 1767225600123000000\n" +
    tags + "output\\ power=8 1767225900000000000");
});
test("skip missing or invalid values and reject line breaks", () => {
  assert.equal(format([record("p", null), record("p", Infinity), record("p", 2, "invalid")]), "");
  assert.throws(() => format([record("p\nq", 3)]));
});

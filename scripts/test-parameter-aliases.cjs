const { test } = require("node:test");
const assert = require("node:assert/strict");
const { SolarEdgeCustomAnalysisScraperService: Service } =
  require("../dist/services/solaredge-custom-analysis-service/solaredge-custom-analysis-service");
const { InfluxDbUtils } = require("../dist/services/influxdb-utils.service");

const request = (itemType, ...measurementTypes) => ({
  device: { itemType, id: "123", identifier: "123" },
  deviceName: itemType, measurementTypes,
});

test("aliases are per device type and only affect output", async () => {
  const service = new Service("1", "", "", true, {
    INVERTER: { power: " AC power " }, STRING: { power: "StringW" },
    OPTIMIZER: { output_power: " ", temperature: "Temp" },
  });
  const requests = [request("INVERTER", "power"), request("STRING", "power"),
    request("OPTIMIZER", "output_power", "temperature")];
  service.api.post = async (_, { datasources }) => {
    assert.deepEqual(datasources.map(d => d.metrics.map(m => m.uri ?? m.calculationMetricUri)),
      requests.map(r => r.measurementTypes));
    return { data: {
      meta: { datasetsMeta: datasources.map(d => ({
        reportObject: { entityId: "123" }, metrics: d.metrics.map(m => ({ uri: m.uri ?? m.calculationMetricUri })),
      })) },
      data: datasources.map(d => [["2026-01-01T00:00:00Z", ...d.metrics.map(() => 42)]]),
    } };
  };
  const rows = await service.getMeasurements(requests);
  assert.deepEqual(rows.map(r => r.measurementType), ["AC power", "StringW", "output_power", "Temp"]);
  const { payload } = InfluxDbUtils.formatMeasurementsForInfluxDb3(rows, "PV");
  assert.ok(payload.includes("AC\\ power=42"));
  assert.ok(payload.includes("StringW=42"));
  assert.ok(payload.includes("output_power=42,Temp=42"));
});

test("reject collisions before sending chart request", async () => {
  for (const alias of ["active_power", "type", "time"]) {
    const service = new Service("1", "", "", true, { INVERTER: { power: alias } });
    service.api.post = async () => assert.fail("unexpected request");
    await assert.rejects(service.getMeasurements([request("INVERTER", "power", "active_power")]),
      /duplicate output name|invalid parameter name/);
  }
});

test("SITE, METER and BATTERY aliases reach InfluxDB3", () => {
  for (const [type, key] of [["SITE","produced_energy"], ["METER","active_power_total"], ["BATTERY","power"]]) {
    const service = new Service("1", "", "", true, { [type]: { [key]: "Custom" } });
    const row = { ...request(type, key), measurementType: service.outputName(type, key),
      measurements: [{ time: "2026-01-01T00:00:00Z", measurement: 0 }] };
    const output = InfluxDbUtils.formatMeasurementsForInfluxDb3([row], "PV");
    assert.ok(output.payload.includes('Custom=0,type="' + type + '"'));
  }
});

test("use the native name unless a custom name is supplied", () => {
  const service = new Service("1", "", "");
  assert.equal(service.outputName("INVERTER", "active_power"), "active_power");
  assert.equal(service.outputName("INVERTER", "active_power", {
    INVERTER: { active_power: "Watts" }
  }), "Watts");
});

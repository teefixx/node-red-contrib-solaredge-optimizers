const { test } = require("node:test");
const assert = require("node:assert/strict");
const { SolarEdgeCustomAnalysisScraperService: Service } =
  require("../dist/services/solaredge-custom-analysis-service/solaredge-custom-analysis-service");

test("independent outputs share one native request and preserve zero values", async t => {
  const proto = Service.prototype;
  let Node, requested, calls = 0;
  require("../dist/nodes/solaredge-custom-analysis-scraper")({
    nodes: { registerType: (_, ctor) => { Node = ctor; }, createNode() {} }
  });
  t.mock.method(proto, "login", async () => {});
  t.mock.method(proto, "getTree", async () => ({}));
  t.mock.method(proto, "extractItemsFromTreeByItemType", () => []);
  t.mock.method(proto, "createMeasurementRequestData", (_, types) => {
    requested = types.find(x => x.key === "OPTIMIZER").parameters;
    return [{}];
  });
  const record = measurementType => ({
    device: {itemType:"OPTIMIZER", id:"abc"}, deviceName:"Optimizer 1.0.1",
    measurementType, measurements:[{time:"2026-01-01T00:00:00Z", measurement:0}]
  });
  t.mock.method(proto, "getMeasurements", async () => {
    calls++;
    return requested.map(record);
  });
  t.mock.method(proto, "getLifetimeEnergyMeasurements", async () => [record("LIFETIME_ENERGY")]);
  async function run(options) {
    let handler, output, error;
    const node = { credentials:{}, on: (_, fn) => {handler = fn;}, status(){}, warn(){} };
    Node.call(node, {siteId:"1", selectedItemTypes:["OPTIMIZER"],
      influxDbMeasurement:"SolarEdgeOptimizer", ...options});
    await handler({topic:"test"}, x => { output = x; }, err => { error = err; });
    if (error) throw error;
    return output;
  }
  assert.equal(await run({}), undefined);
  assert.equal(calls, 0);
  const { InfluxDbUtils } = require("../dist/services/influxdb-utils.service");
  const group = t.mock.method(InfluxDbUtils, "groupMeasurements");
  const [db, arr] = await run({
    selectedOptimizerParameters:["output_power","output_voltage"],
    arrayParameters:{OPTIMIZER:["output_power","temperature"]},
    parameterAliases:{OPTIMIZER:{output_power:"power"}}
  });
  assert.equal(calls, 1);
  assert.equal(group.mock.callCount(), 1);
  assert.deepEqual(group.mock.calls[0].result[0].fields,
    {output_power:0,output_voltage:0,temperature:0});
  assert.deepEqual(requested, ["output_power","output_voltage","temperature"]);
  assert.match(db.payload, /power=0,output_voltage=0,type=/);
  assert.doesNotMatch(db.payload, /temperature/);
  assert.deepEqual(arr.payload, [{
    measurement:"SolarEdgeOptimizer", fields:{power:0,temperature:0,type:"OPTIMIZER"},
    tags:{description:"Panel 1.0.01",serialNumber:"abc"},
    timestamp:Date.parse("2026-01-01T00:00:00Z")
  }]);
  assert.equal(arr.topic, "test");
  assert.equal(arr.debug, undefined);
  assert.equal((await run({selectedOptimizerParameters:["temperature"]}))[1], null);
  assert.equal((await run({arrayParameters:{OPTIMIZER:["temperature"]}}))[0], null);
  const oldArray = await run({formatForInfluxDb:false, selectedOptimizerParameters:["temperature"]});
  assert.equal(oldArray[0], null);
  assert.deepEqual(oldArray[1].payload[0].fields,{temperature:0,type:"OPTIMIZER"});
  const lifetime = await run({arrayLifetimeEnergy:true});
  assert.equal(lifetime[0], null);
  assert.deepEqual(lifetime[1].payload[0].fields,{LIFETIME_ENERGY:0,type:"OPTIMIZER"});
  const options = {
    selectedOptimizerParameters:["output_power","temperature"],
    arrayParameters:{OPTIMIZER:["temperature","output_power"]},
    parameterAliases:{OPTIMIZER:{output_power:"power"}}
  };
  const [line, batch] = await run(options);
  assert.deepEqual(batch.payload, arr.payload);
  assert.equal(line.payload, 'SolarEdgeOptimizer,description=Panel\\ 1.0.01,serialNumber=abc power=0,temperature=0,type="OPTIMIZER" 1767225600000000000');
  t.mock.method(proto, "getMeasurements", async () => [{
    ...record("temperature"),
    measurements:[{time:"2026-01-01T00:00:00Z",measurement:null}]
  }]);
  assert.equal(await run(options), undefined);
});

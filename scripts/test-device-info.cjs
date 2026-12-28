const {test} = require("node:test");
const assert = require("node:assert/strict");
const {deviceMapper} = require("../dist/services/device-info");
const {InfluxDbUtils} = require("../dist/services/influxdb-utils.service");
const point = (deviceId, deviceName="Inverter 1") => ({
  measurement:"PV", timestamp:1000, fields:{power:0},
  tags:{itemType:"INVERTER",deviceId,deviceName,identifier:"ID-"+deviceId}
});
const line = (options, rows=[point("ABC")]) =>
  InfluxDbUtils.toLineProtocol(rows, {INVERTER:options}).payload;

test("custom names work independently of each output selection", () => {
  const options = {influx:["serialNumber","type","identifier"], array:["description","identifier","type"],
    aliases:{description:"Position", type:"Kind", serialNumber:"Serial", identifier:"Device Key"}};
  assert.equal(line(options),'PV,Serial=ABC,Device\\ Key=ID-ABC power=0,Kind="INVERTER" 1000000000');
  assert.deepEqual(deviceMapper({INVERTER:options},"array")(point("ABC")).tags,
    {Position:"Inverter 1","Device Key":"ID-ABC"});
  assert.equal(line({influx:["description"]}),"PV,description=Inverter\\ 1 power=0 1000000000");
});
test("no identifying tag, unavailable serial and duplicate output names are rejected",()=>{
  for (const influx of [[],["type"]]) assert.throws(()=>line({influx}),/No usable/);
  for (const serial of ["0",undefined," "]) {
    assert.throws(()=>line({influx:["serialNumber"]},[point(serial)]),/No usable/);
  }
  assert.throws(()=>line({aliases:{description:"power"}}),/duplicate/);
  assert.throws(()=>line({aliases:{type:"description"}}),/duplicate/);
  assert.throws(()=>line({aliases:{description:"time"}}),/Invalid/);
  assert.throws(()=>deviceMapper({INVERTER:{array:["type"]}},"array")(point("a")),/No usable/);
});
test("distinct devices cannot silently share one InfluxDB tag set",()=>{
  const rows = [point("A"),point("B")];
  assert.throws(()=>line({influx:["description","type"]},rows),/Duplicate device tags/);
  assert.equal(line({influx:["description","serialNumber"]},rows).split("\n").length,2);
  assert.throws(()=>line({},[point("A"),point("A")]),/Duplicate InfluxDB/);
  rows[1].timestamp++;
  assert.throws(()=>line({influx:["description"]},rows),/Duplicate device tags/);
});
test("an unsafe InfluxDB configuration warns and leaves the valid array available", async t => {
  const {SolarEdgeCustomAnalysisScraperService:Service} =
    require("../dist/services/solaredge-custom-analysis-service/solaredge-custom-analysis-service");
  const proto = Service.prototype;
  t.mock.method(proto, "login", async()=>{});
  t.mock.method(proto, "getTree", async()=>({}));
  t.mock.method(proto, "extractItemsFromTreeByItemType", ()=>[]);
  t.mock.method(proto, "getMeasurements", async()=>["A","B"].map(id=>({
    device:{itemType:"INVERTER",id},deviceName:"Duplicate",measurementType:"power",
    measurements:[{time:"2026-01-01T00:00:00Z",measurement:12}]
  })));
  let Node, input, output, warning, status;
  require("../dist/nodes/solaredge-custom-analysis-scraper")({
    nodes:{registerType:(_,ctor)=>{Node=ctor;},createNode(){}}
  });
  const node={credentials:{}, on:(_,cb)=>{input=cb;}, warn:v=>{warning=v;},status:v=>{status=v;}};
  Node.call(node,{siteId:"1",selectedItemTypes:["INVERTER"],selectedInverterParameters:["power"],
    arrayParameters:{INVERTER:["power"]},deviceInfo:{INVERTER:{influx:["description","type"]}}});
  await input({},m=>{output=m;},err=>assert.ifError(err));
  assert.equal(output[0],null);
  assert.equal(output[1].payload.length,2);
  assert.equal(status.fill,"yellow");
  assert.match(warning,/Duplicate device tags/);
});

test("all six types share database aliases, tag eligibility and normalized values", () => {
  for (const type of ["SITE","STRING","INVERTER","METER","BATTERY","OPTIMIZER"]) {
    const row = point("ABC","Optimizer 1.0.1");
    row.tags.itemType = type;
    for (const aliases of [undefined, {type:"",description:"",serialNumber:""}, {type:"Kind",description:"Name",serialNumber:"Serial"}]) {
      const config = {[type]:{aliases}};
      const db = deviceMapper(config,"influx")(row);
      const array = deviceMapper(config,"array")(row);
      assert.deepEqual(array, db);
      assert.equal(array.fields[aliases ? aliases.type || "itemType" : "type"],type);
      assert.equal(array.tags[aliases ? aliases.description || "deviceName" : "description"],
        type === "OPTIMIZER" ? "Panel 1.0.01" : "Optimizer 1.0.1");
      assert.equal(array.tags[aliases ? aliases.serialNumber || "deviceId" : "serialNumber"],
        ["SITE","STRING"].includes(type) ? undefined : "ABC");
      assert.equal(array.tags.identifier,undefined);
    }
  }
});

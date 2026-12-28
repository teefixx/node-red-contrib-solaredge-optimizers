// Run after build with jsdom@26 and jquery@3 and jquery-ui-dist@1.13.3 available on NODE_PATH.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const html = fs.readFileSync("dist/nodes/solaredge-custom-analysis-scraper.html", "utf8");
const { window } = new (require("jsdom").JSDOM)(html, { runScripts: "outside-only" });
const $ = window.$ = require("jquery")(window);
window.eval(fs.readFileSync(require.resolve("jquery-ui-dist/jquery-ui.js"),"utf8"));
let definition;
window.RED = { nodes: { registerType: (_, d) => { definition = d; } } };
window.eval(fs.readFileSync("resources/custom-analysis-parameters.js", "utf8"));
window.eval($('script[type="text/javascript"]').text());
const template = $("script[data-template-name]").html();
const node = { selectedItemTypes: ["OPTIMIZER"] };
function open() {
  $("body").html(template);
  definition.oneditprepare.call(node);
}
function verify(type, count) {
  const fields = $('.se-parameter-alias[data-device="' + type + '"]');
  assert.equal(fields.length, count);
  assert.equal(fields.parents().filter(function () { return $(this).css("display") === "none"; }).length, 0);
  assert.equal($('#tfx-param-tabs [aria-pressed="true"]').text(), type);
}
open();
verify("OPTIMIZER", 10);
const toggle = type => $('#node-input-item-types-container [data-id="' + type + '"]').trigger("click");
const select = type => $('#tfx-param-tabs [data-type="' + type + '"]').trigger("click");
const alias = () => $('.se-parameter-alias[data-parameter="output_power"][data-device="OPTIMIZER"]');
alias().val("PanelW");
toggle("INVERTER");
select("INVERTER");
verify("INVERTER", 38);
toggle("STRING");
select("STRING");
verify("STRING", 2);
toggle("STRING");
toggle("INVERTER");
toggle("OPTIMIZER");
assert.equal($("#tfx-param-tabs-content").css("display"), "none");
toggle("OPTIMIZER");
verify("OPTIMIZER", 10);
definition.oneditsave.call(node);
open();
verify("OPTIMIZER", 10);
assert.equal(alias().val(), "PanelW");
console.log("Editor visibility and alias persistence OK");
const defs = window.SOLAREDGE_TFX_CUSTOM_ANALYSIS_ENUMS;
for (const type of defs.ITEM_TYPES) {
  if (type !== "OPTIMIZER") toggle(type);
}
for (const type of defs.ITEM_TYPES) {
  select(type);
  const panel = $("#tfx-param-tab-" + type.toLowerCase());
  assert.notEqual(panel.css("display"), "none");
  const names = panel.find("input[data-id]").map(function () { return this.dataset.id; }).get();
  assert.deepEqual(names, Array.from(defs[type + "_PARAMETERS"]));
  assert.equal(panel.find(".se-parameter-alias[autocomplete=off]").length,
    names.length);
  assert.equal(panel.find(".se-parameter-alias[placeholder]").length, 0);
  panel.find(".se-parameter-alias").first().val(type + "_value");
  panel.find("input[data-id]").first().prop("checked", true);
  console.log(type, names.length);
}

definition.oneditsave.call(node);
open();
for (const type of defs.ITEM_TYPES) {
  select(type);
  const panel = $("#tfx-param-tab-" + type.toLowerCase());
  assert.equal(panel.find(".se-parameter-alias").first().val(), type + "_value");
  assert.equal(panel.find("input[data-id]").first().prop("checked"), true);
}

assert.equal(definition.outputs, 2);
assert.equal($("#tfx-param-tabs-content input[data-array]").length, 109);
const opt = $("#tfx-param-tab-optimizer");
opt.find('[data-all="data-array"]').trigger("click");
assert.equal(opt.find("[data-array]:checked").length, 10);
assert.equal(opt.find("[data-id]:checked").length, 1);
opt.find('[data-array="temperature"]').trigger("click");
definition.oneditsave.call(node);
open();
assert.equal($("#tfx-param-tab-optimizer [data-array]:checked").length, 9);
assert.equal($("#tfx-param-tab-optimizer [data-id]:checked").length, 1);
node.formatForInfluxDb = false;
delete node.arrayParameters;
node.selectedOptimizerParameters = ["temperature"];
open();
assert.equal($("#tfx-param-tab-optimizer [data-id]:checked").length, 0);
assert.equal($("#tfx-param-tab-optimizer [data-array=temperature]:checked").length, 1);
assert.equal("useLegacyParameterNames" in definition.defaults, false);
assert.equal($("#node-input-useLegacyParameterNames").length, 0);

assert.equal($("[data-info-type]").length, 6);
assert.equal($("input[data-info-output]").length, 48);
assert.equal($("input[data-info-alias]").length, 24);
for (const type of defs.ITEM_TYPES) {
  const section = $('[data-info-type="'+type+'"]');
  const box = (output,key) => section.find('[data-info-output="'+output+'"][data-info-key="'+key+'"]');
  assert.equal(box("array","serialNumber").prop("disabled"),["SITE","STRING"].includes(type));
  assert.equal(box("array","identifier").prop("checked"),false);
  assert.equal(section.find("[data-info-alias=description]").val(),"description");
  assert.equal(section.find("[data-info-alias=serialNumber]").val(),"serialNumber");
  assert.equal(section.find("[data-info-alias=type]").val(),"type");
  section.find("[data-info-alias=type]").val("");
  assert.equal(box("influx","identifier").prop("checked"),false);
  assert.equal(box("influx","serialNumber").prop("disabled"),["SITE","STRING"].includes(type));
  for (const output of ["influx","array"]) {
    for (const k of ["serialNumber","identifier","description"]) {
      if (box(output,k).prop("checked")) box(output,k).trigger("click");
    }
    assert.equal(box(output,"description").prop("checked"),true);
    assert.match(section.find("[role=alert]").text(), /identifying tag/);
  }
  box("influx","identifier").trigger("click");
  box("influx","description").trigger("click");
  section.find("[data-info-alias=description]").val("Location");
}
definition.oneditsave.call(node);
open();
for (const type of defs.ITEM_TYPES) {
  const section = $('[data-info-type="'+type+'"]');
  assert.equal(section.find("[data-info-alias=description]").val(),"Location");
  assert.equal(section.find("[data-info-alias=type]").val(),"");
  assert.deepEqual(Array.from(node.deviceInfo[type].influx),["type","identifier"]);
  assert.deepEqual(Array.from(node.deviceInfo[type].array),["description","type"]);
  assert.equal(section.find("[data-info-output=influx][data-info-key=description]").prop("checked"),false);
}

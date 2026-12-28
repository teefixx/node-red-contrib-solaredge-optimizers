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

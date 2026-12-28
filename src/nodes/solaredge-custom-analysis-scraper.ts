import { selectedInfo, deviceMapper, DeviceInfoError } from "../services/device-info";
import { NodeAPI, NodeMessage, NodeMessageInFlow } from "node-red";
import { SolarEdgeCustomAnalysisScraperConfig } from "../models/types";
import { InfluxDbUtils } from "../services/influxdb-utils.service";
import { DateRangeUtils } from "../services/date-range-utils";
import { SolarEdgeCustomAnalysisScraperService } from "../services/solaredge-custom-analysis-service/solaredge-custom-analysis-service";
import { ItemType } from "../models";
import {
  AnyParameter,
  MeasurementGranularity,
} from "../services/solaredge-custom-analysis-service/models/parameters";
import {
  MeasurementRequestData,
} from "../services/solaredge-custom-analysis-service/models/measurement-request";
import { Measurements } from "../services/solaredge-custom-analysis-service/models/measurements";

module.exports = function (RED: NodeAPI) {
  function SolarEdgeCustomAnalysisScraperNode(
    this: any,
    config: SolarEdgeCustomAnalysisScraperConfig,
  ) {
    RED.nodes.createNode(this, config);

    const queryHours = Number(config.queryHours ?? (config.measurementGranularity === "DAY" ? "24" : "1"));
    const lastQuery = () => new Date().toLocaleString("en-GB", {
      dateStyle: "short", timeStyle: "medium",
    });
    this.siteId = config.siteId;
    this.timeZoneSettings = config.timeZoneSettings;
    const oldArray = config.formatForInfluxDb === false && !config.arrayParameters;
    const influxLifetime = !oldArray && !!config.collectLifetimeEnergy;
    const arrayLifetime = oldArray ? !!config.collectLifetimeEnergy : !!config.arrayLifetimeEnergy;
    this.measurementGranularity =
      (config.measurementGranularity as MeasurementGranularity) || "FIVE_MINUTES";
    this.influxDbMeasurement = config.influxDbMeasurement;
    this.selectedItemTypes = config.selectedItemTypes || [];
    this.selectedSiteParameters = config.selectedSiteParameters || [];
    this.selectedInverterParameters = config.selectedInverterParameters || [];
    this.selectedStringParameters = config.selectedStringParameters || [];
    this.selectedOptimizerParameters = config.selectedOptimizerParameters || [];
    this.selectedMeterParameters = config.selectedMeterParameters || [];
    this.selectedBatteryParameters = config.selectedBatteryParameters || [];
    const node = this;

    node.on(
      "input",
      async function (
        msg: NodeMessageInFlow,
        send: (msg: (NodeMessage | null)[]) => void,
        done: (err?: Error) => void,
      ) {
        try {
          // optional past date range (UTC calendar days, YYYY-MM-DD)
          const { startDate, endDate } = DateRangeUtils.parseDateRange(msg);
          const scraper = new SolarEdgeCustomAnalysisScraperService(
            node.siteId,
            node.credentials.username,
            node.credentials.password,
            true, // Keep native metric names until each output is filtered.
          );


          // create measurement types
          const measurementTypes: {
            key: ItemType;
            parameters: AnyParameter[];
          }[] = [
            { key: "SITE", parameters: node.selectedSiteParameters },
            { key: "INVERTER", parameters: node.selectedInverterParameters },
            { key: "STRING", parameters: node.selectedStringParameters },
            { key: "OPTIMIZER", parameters: node.selectedOptimizerParameters },
            { key: "METER", parameters: node.selectedMeterParameters },
            { key: "BATTERY", parameters: node.selectedBatteryParameters },
          ];

          // Filter by native metric before applying aliases.
          const routes = new Map<string, Map<string, string>>();
          function route(type: ItemType, fields: string[], array: boolean, lifetime: boolean) {
            const names = new Map<string, string>();
            const native = [...fields];
            if (lifetime) native.push("LIFETIME_ENERGY");
            for (const field of new Set(native)) {
              const name = scraper.outputName(type, field, config.parameterAliases);
              if ([...names.values()].includes(name)) throw new Error(type + ": duplicate output name " + name);
              names.set(field, name);
            }
            routes.set(type + ":" + array, names);
            return names;
          }
          for (const entry of measurementTypes) {
            const {key, parameters} = entry;
            if (!node.selectedItemTypes.includes(key)) continue;
            const db = route(key, oldArray ? [] : parameters, false, influxLifetime);
            const arr = route(key, oldArray ? parameters : config.arrayParameters?.[key] || [], true, arrayLifetime);
            entry.parameters = [...new Set([...db.keys(), ...arr.keys()])]
              .filter(field => field !== "LIFETIME_ENERGY") as AnyParameter[];
          }
          if (![...routes.values()].some(names => names.size)) {
            node.status({ fill: "yellow", shape: "ring", text: "Select at least one parameter" });
            done();
            return;
          }
          await scraper.login();
          const tree = await scraper.getTree();

          // create measurement request data for all selected item types and parameters
          const measurementRequestData: MeasurementRequestData = [];
          node.selectedItemTypes.forEach((t: ItemType) => {
            const currentItems = scraper.extractItemsFromTreeByItemType(t, tree);
            const currentRequestData = scraper.createMeasurementRequestData(
              currentItems,
              measurementTypes,
            );
            measurementRequestData.push(...currentRequestData);
          });

          // get measurements
          const measurements: Measurements = await scraper.getMeasurements(
            measurementRequestData,
            node.measurementGranularity,
            startDate,
            endDate,
            queryHours,
          );
          // collect lifetime energy data if selected
          if (influxLifetime || arrayLifetime) {
            const lifetimeEnergyMeasurements =
              await scraper.getLifetimeEnergyMeasurements(
                tree,
                node.selectedItemTypes,
                measurements,
                true,
              );
            measurements.push(...lifetimeEnergyMeasurements);
          }
          // Validate and group the entire response once, before routing any fields.
          const table = node.influxDbMeasurement || "optimizers";
          const rows = InfluxDbUtils.groupMeasurements(measurements, table);
          function project(array: boolean) {
            return rows.flatMap(row => {
              const names = routes.get(row.tags.itemType + ":" + array);
              if (!names) return [];
              const fields: typeof row.fields = {};
              for (const [metric, value] of Object.entries(row.fields)) {
                const name = names.get(metric);
                if (name) fields[name] = value;
              }
              return Object.keys(fields).length ? [{ ...row, fields }] : [];
            });
          }
          const sameSelection = node.selectedItemTypes.every((type: ItemType) => {
            const db = routes.get(type + ":false")!;
            const arr = routes.get(type + ":true")!;
            return db.size === arr.size && [...db].every(([key, name]) => arr.get(key) === name);
          });
          const db = project(false);
          const array = sameSelection ? db : project(true);
          // Never send a partial batch on an unsafe output. Keep the other port independent.
          const warnings: string[] = [];
          function checked<T>(make: () => T) {
            try { return make(); }
            catch (err) {
              if (!(err instanceof DeviceInfoError)) throw err;
              warnings.push(err.message);
              node.warn(err.message);
              return null;
            }
          }
          const shared = sameSelection && node.selectedItemTypes.every((type: ItemType) => {
            const dbKeys = new Set(selectedInfo(config.deviceInfo, type, "influx"));
            const arrayKeys = new Set(selectedInfo(config.deviceInfo, type, "array"));
            return dbKeys.size === arrayKeys.size && [...dbKeys].every(key => arrayKeys.has(key));
          });
          const points = db.length ? checked(() => db.map(deviceMapper(config.deviceInfo, "influx"))) : null;
          const batch = shared ? points : array.length
            ? checked(() => array.map(deviceMapper(config.deviceInfo, "array"))) : null;
          const lp = points ? checked(() => InfluxDbUtils.serialize(points)) : null;
          const first = lp?.debug.output ? { ...msg, ...lp } : null;
          const second = batch ? { ...msg, payload: batch } : null;
          if (warnings.length) {
            if (first || second) send([first, second]);
            node.status({ fill: "yellow", shape: "ring", text: warnings.join(" / ") });
            done();
            return;
          }
          if (!first && !second) {
            node.status({ fill: "yellow", shape: "ring", text: "0 records " + lastQuery() });
            done();
            return;
          }
          send([first, second]);
          node.status({ fill: "green", shape: "dot", text: "Success " + lastQuery() });
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : "Unknown error occurred";
          node.warn(`Error while fetching optimizer data: ${errorMessage}`);
          node.status({ fill: "red", shape: "ring", text: "Error " + lastQuery() });
          done(new Error(errorMessage));
          return;
        }
        done();
      },
    );
  }

  RED.nodes.registerType(
    "solaredge-custom-analysis-scraper-tfx",
    SolarEdgeCustomAnalysisScraperNode,
    {
      credentials: {
        username: { type: "text" },
        password: { type: "password" },
      },
    },
  );
};

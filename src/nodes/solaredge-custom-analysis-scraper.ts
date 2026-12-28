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
    this.collectLifetimeEnergy = config.collectLifetimeEnergy;
    this.measurementGranularity =
      (config.measurementGranularity as MeasurementGranularity) || "FIVE_MINUTES";
    this.useLegacyParameterNames = config.useLegacyParameterNames || false;
    this.formatForInfluxDb = config.formatForInfluxDb;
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
        send: (msg: NodeMessage | NodeMessage[]) => void,
        done: (err?: Error) => void,
      ) {
        try {
          // optional past date range (UTC calendar days, YYYY-MM-DD)
          const { startDate, endDate } = DateRangeUtils.parseDateRange(msg);
          const scraper = new SolarEdgeCustomAnalysisScraperService(
            node.siteId,
            node.credentials.username,
            node.credentials.password,
            node.formatForInfluxDb,
            config.parameterAliases,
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

          if (!node.collectLifetimeEnergy && !measurementTypes.some(
            ({ key, parameters }) => node.selectedItemTypes.includes(key) && parameters.length
          )) {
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
            node.formatForInfluxDb ? false : node.useLegacyParameterNames,
            startDate,
            endDate,
            queryHours,
          );
          // collect lifetime energy data if selected
          if (node.collectLifetimeEnergy) {
            const lifetimeEnergyMeasurements =
              await scraper.getLifetimeEnergyMeasurements(
                tree,
                node.selectedItemTypes,
                measurements,
                true,
              );
            measurements.push(...lifetimeEnergyMeasurements);
          }
          // convert time to ISO string if UTC is selected
          if (node.timeZoneSettings === "UTC") {
            measurements.forEach((m) => {
              m.measurements.forEach((record) => {
                record.time = new Date(record.time).toISOString();
              });
            });
          }
          // format for InfluxDB if selected
          if (node.formatForInfluxDb) {
            const influxFormattedMeasurements =
              InfluxDbUtils.formatMeasurementsForInfluxDb3(
                measurements,
                node.influxDbMeasurement,
              );
            if (!influxFormattedMeasurements.debug.output) {
              node.status({ fill: "yellow", shape: "ring",
                text: "0/" + influxFormattedMeasurements.debug.input + " records " + lastQuery() });
              done();
              return;
            }
            Object.assign(msg, influxFormattedMeasurements);
          } else {
            msg.payload = measurements;
          }

          node.status({ fill: "green", shape: "dot", text: "Success " + lastQuery() });
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : "Unknown error occurred";
          node.warn(`Error while fetching optimizer data: ${errorMessage}`);
          node.status({ fill: "red", shape: "ring", text: "Error " + lastQuery() });
          if (node.formatForInfluxDb) {
            done(new Error(errorMessage));
            return;
          }
          msg.payload = { error: errorMessage };
        }

        send(msg);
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

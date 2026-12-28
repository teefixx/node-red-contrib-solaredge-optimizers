import { InfluxDbEntry } from "../models/types";
import { Measurements } from "./solaredge-diagram-scraper-service/models/measurements";

export class InfluxDbUtils {
  static formatMeasurementsForInfluxDb3(
    measurements: Measurements,
    influxMeasurementName: string,
  ) {
    function escapeName(value: string, table = false): string {
      if (!value || /[\r\n]/.test(value) || (table && value.startsWith("#"))) {
        throw new Error("Invalid InfluxDB3 name or tag");
      }
      return value.replace(table ? /[\\ ,]/g : /[\\ ,=]/g, "\\$&");
    }

    const table = escapeName(influxMeasurementName, true);
    const points = this.formatMeasurementsForInfluxDb(measurements, influxMeasurementName, true);
    const lines: string[] = [];
    for (const point of points) {
      const { itemType, deviceName, deviceId } = point.tags;
      if (!["SITE", "INVERTER", "STRING", "OPTIMIZER", "METER", "BATTERY"].includes(itemType)) continue;
      if (!Number.isSafeInteger(point.timestamp)) continue;

      const fields: string[] = [];
      for (const [key, value] of Object.entries(point.fields)) {
        if (!Number.isFinite(value) || key === "type") continue;
        fields.push(escapeName(key) + "=" + value);
      }
      if (!fields.length) continue;
      fields.push('type="' + itemType + '"');

      let line = table;
      if (deviceName) {
        const description = itemType === "OPTIMIZER"
          ? deviceName.replace(/^Optimizer\s+/i, "Panel ")
              .replace(/(\d+\.\d+\.)(\d)$/, (_, prefix, digit) => prefix + "0" + digit)
          : deviceName;
        line += ",description=" + escapeName(description);
      }
      if (itemType !== "STRING" && itemType !== "SITE" && deviceId && String(deviceId) !== "0") {
        line += ",serialNumber=" + escapeName(String(deviceId));
      }
      const ns = BigInt(point.timestamp) * 1000000n;
      lines.push(line + " " + fields.join(",") + " " + ns);
    }
    return {
      payload: lines.join("\n"),
      source: "Optimizers",
      debug: { input: points.length, output: lines.length, sample: lines.slice(0, 3) },
    };
  }

  static formatMeasurementsForInfluxDb(
    measurements: Measurements,
    influxMeasurementName: string,
    separateDevices = false,
  ): InfluxDbEntry[] {
    // Group by device and timestamp
    const groupedData = new Map<
      string,
      Map<
        number,
        { fields: Record<string, number>; tags: Record<string, string> }
      >
    >();

    measurements.forEach((record) => {
      // Create unique device key
      const deviceKey = separateDevices
        ? JSON.stringify([record.device.itemType, record.device.id, record.device.identifier, record.deviceName])
        : `${record.device.itemType}_${
        record.device.id || record.device.identifier || record.deviceName
      }`;

      // Extract tags from device info (without measurementType)
      const tags: Record<string, string> = {
        itemType: record.device.itemType,
        deviceName: record.deviceName,
      };

      // Add device-specific tags if present
      if (record.device.id) tags.deviceId = record.device.id;
      if (record.device.identifier) tags.identifier = record.device.identifier;
      // if (record.device.connectedToInverter)
      //   tags.connectedToInverter = record.device.connectedToInverter;

      // Process each measurement point
      record.measurements.forEach((point) => {
        // Skip null measurements
        if (point.measurement === null) return;

        const timestamp = new Date(point.time).getTime();

        // Get or create device group
        if (!groupedData.has(deviceKey)) {
          groupedData.set(deviceKey, new Map());
        }
        const deviceGroup = groupedData.get(deviceKey)!;

        // Get or create timestamp entry
        if (!deviceGroup.has(timestamp)) {
          deviceGroup.set(timestamp, { fields: {}, tags: { ...tags } });
        }
        const entry = deviceGroup.get(timestamp)!;

        // Add measurement as field (use measurementType as field name)
        entry.fields[record.measurementType] = point.measurement;
      });
    });

    // Convert grouped data to InfluxDB entries
    const influxData: InfluxDbEntry[] = [];
    groupedData.forEach((deviceGroup) => {
      deviceGroup.forEach((entry, timestamp) => {
        influxData.push({
          measurement: influxMeasurementName,
          fields: entry.fields,
          tags: entry.tags,
          timestamp: timestamp,
        });
      });
    });

    return influxData;
  }
}

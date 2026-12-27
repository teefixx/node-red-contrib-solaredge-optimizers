import { InfluxDbEntry } from "../models/types";
import { Measurements } from "./solaredge-diagram-scraper-service/models/measurements";

export class InfluxDbUtils {
  static formatMeasurementsForInfluxDb3(
    measurements: Measurements,
    influxMeasurementName: string,
  ): string {
    function escapeName(value: string, table = false): string {
      if (!value || /[\r\n]/.test(value) || (table && value.startsWith("#"))) {
        throw new Error("Invalid InfluxDB3 name or tag");
      }
      return value.replace(table ? /[\\ ,]/g : /[\\ ,=]/g, "\\$&");
    }

    const table = escapeName(influxMeasurementName, true);
    const lines: string[] = [];
    // Reuse device grouping and tag names from the original batch formatter.
    for (const point of this.formatMeasurementsForInfluxDb(measurements, influxMeasurementName)) {
      if (!Number.isSafeInteger(point.timestamp)) continue;
      const fields = Object.entries(point.fields)
        .filter(([, value]) => Number.isFinite(value))
        .map(([key, value]) => escapeName(key) + "=" + value);
      if (!fields.length) continue;
      const tags = Object.entries(point.tags)
        .filter(([, value]) => value)
        .map(([key, value]) => "," + escapeName(key) + "=" + escapeName(value))
        .join("");
      const ns = BigInt(point.timestamp) * 1000000n;
      lines.push(table + tags + " " + fields.join(",") + " " + ns);
    }
    return lines.join("\n");
  }

  static formatMeasurementsForInfluxDb(
    measurements: Measurements,
    influxMeasurementName: string,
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
      const deviceKey = `${record.device.itemType}_${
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

import { deviceMapper, DeviceInfo, DeviceInfoError } from "./device-info";
import { InfluxDbEntry } from "../models/types";
import { Measurements } from "./solaredge-custom-analysis-service/models/measurements";

export class InfluxDbUtils {
  static formatMeasurementsForInfluxDb3(
    measurements: Measurements,
    influxMeasurementName: string,
  ) {
    return this.toLineProtocol(this.groupMeasurements(measurements, influxMeasurementName));
  }

  static toLineProtocol(points: InfluxDbEntry[], config?: DeviceInfo) {
    return this.serialize(points.map(deviceMapper(config, "influx")));
  }

  static serialize(points: InfluxDbEntry[]) {
    function escapeName(value: string, table = false): string {
      if (!value || /[\r\n]/.test(value) || (table && value.startsWith("#"))) {
        throw new Error("Invalid InfluxDB3 name or tag");
      }
      return value.replace(table ? /[\\ ,]/g : /[\\ ,=]/g, "\\$&");
    }

    const lines: string[] = [];
    const keys = new Set<string>();
    for (const point of points) {
      const fields: string[] = [];
      for (const [key, value] of Object.entries(point.fields)) {
        const encoded = typeof value === "string"
          ? '"' + value.replace(/["\\]/g, "\\$&") + '"'
          : String(value);
        fields.push(escapeName(key) + "=" + encoded);
      }
      if (!fields.length) continue;
      let line = escapeName(point.measurement, true);
      for (const [key, value] of Object.entries(point.tags)) {
        line += "," + escapeName(key) + "=" + escapeName(value);
      }
      const identity = JSON.stringify([point.measurement, Object.entries(point.tags).sort(),point.timestamp]);
      if (keys.has(identity)) throw new DeviceInfoError("Duplicate InfluxDB series and timestamp. Select another identifying tag.");
      keys.add(identity);
      const ns = BigInt(point.timestamp) * 1000000n;
      lines.push(line + " " + fields.join(",") + " " + ns);
    }
    return {
      payload: lines.join("\n"),
      source: "Optimizers",
      debug: { input: points.length, output: lines.length, sample: lines.slice(0, 3) },
    };
  }

  // Both outputs use the same validated device/time rows.
  static groupMeasurements(records: Measurements, measurement: string): InfluxDbEntry[] {
    const devices = new Map<string, Map<number, InfluxDbEntry>>();
    for (const record of records) {
      const { itemType, id, identifier } = record.device;
      const field = record.measurementType;
      if (!["SITE", "INVERTER", "STRING", "OPTIMIZER", "METER", "BATTERY"].includes(itemType)) continue;
      if (!field || field === "type" || field === "__proto__") continue;
      const tags: Record<string, string> = { itemType, deviceName: record.deviceName };
      if (id) tags.deviceId = id;
      if (identifier) tags.identifier = identifier;
      const key = JSON.stringify([itemType, id, identifier, record.deviceName, record.device.uuid]);
      const rows = devices.get(key) ?? new Map<number, InfluxDbEntry>();
      devices.set(key, rows);
      for (const point of record.measurements) {
        const value = point.measurement;
        if (typeof value === "string") {
          if (!value.trim() || /[\r\n]/.test(value)) continue;
        } else if (typeof value !== "number" || !Number.isFinite(value)) continue;
        if (!point.time) continue;
        const timestamp = new Date(point.time).getTime();
        if (!Number.isSafeInteger(timestamp)) continue;
        const row = rows.get(timestamp) ?? { measurement, fields: {}, tags: { ...tags }, timestamp };
        row.fields[field] = value;
        rows.set(timestamp, row);
      }
    }
    return Array.from(devices.values()).flatMap(rows => Array.from(rows.values()));
  }
}

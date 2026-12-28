import type { InfluxDbEntry } from "../models/types";

const original = {
  description: "deviceName", serialNumber: "deviceId", type: "itemType", identifier: "identifier",
} as const;
type Key = keyof typeof original;
type Output = "influx" | "array";
export type DeviceInfo = Record<string, {
  influx?: Key[];
  array?: Key[];
  aliases?: Partial<Record<Key, string>>;
}>;

export class DeviceInfoError extends Error {}

export function selectedInfo(config: DeviceInfo | undefined, type: string, output: Output): Key[] {
  return (config?.[type]?.[output] ?? ["description", "serialNumber", "type"])
    .filter(key => key !== "serialNumber" || !["SITE", "STRING"].includes(type)) as Key[];
}

// Validate the final identities, not just the configured checkboxes. A device
// may have no serial, and two different devices may have the same display name.
export function deviceMapper(config: DeviceInfo = {}, output: Output) {
  const identities = new Map<string, string>();
  const columns = new Map<string, string>();
  const influx = output === "influx";
  return (row: InfluxDbEntry) => {
    const { itemType } = row.tags;
    const settings = config[itemType];
    const enabled = selectedInfo(config, itemType, output);
    const tags: Record<string, string> = {};
    const fields = { ...row.fields };
    const seen = new Set(Object.keys(fields));
    const identity: [string, string][] = [];
    function fail(reason: string): never {
      throw new DeviceInfoError(itemType + " (" + (influx ? "InfluxDB" : "Array") + "): " + reason);
    }
    function register(name: string, role: string) {
      if (columns.has(name) && columns.get(name) !== role) fail("Conflicting column " + name);
      columns.set(name, role);
    }
    for (const name of seen) register(name, "measurement");
    for (const key of Object.keys(original) as Key[]) {
      if (!enabled.includes(key)) continue;
      // An absent alias preserves the 0.8.1 database schema. An explicit blank opts into the native name.
      const name = (settings?.aliases?.[key] ?? key).trim() || original[key];
      if (/[\r\n]/.test(name) || ["time", "__proto__", "constructor", "prototype"].includes(name) || seen.has(name)) {
        fail("Invalid or duplicate name " + name);
      }
      seen.add(name);
      register(name, key);
      let value = row.tags[original[key]];
      if (value == null || !String(value).trim()) continue;
      value = String(value);
      if (key === "serialNumber" && value.trim() === "0") continue;
      if (key === "description" && itemType === "OPTIMIZER") {
        value = value.replace(/^Optimizer\s+/i, "Panel ")
          .replace(/(\d+\.\d+\.)(\d)$/, (_, prefix, digit) => prefix + "0" + digit);
      }
      if (key === "type") fields[name] = value;
      else tags[name] = value;
      if (key !== "type" && value.trim() !== "0") identity.push([name, value]);
    }
    if (!identity.length) fail("No usable device tag. Select description, serialNumber or identifier.");
    const signature = JSON.stringify(identity.sort(([a], [b]) => a.localeCompare(b)));
    const source = JSON.stringify([row.tags.itemType, row.tags.deviceId, row.tags.identifier, row.tags.deviceName]);
    const previous = identities.get(signature);
    if (previous !== undefined && previous !== source) fail("Duplicate device tags. Select another identifying tag.");
    identities.set(signature, source);
    return { ...row, fields, tags };
  };
}

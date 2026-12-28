# SolarEdge optimizers TFX for Node-RED

This fork uses separate package and node names ending in `-tfx`. It can coexist with the original package. Existing flows keep their original node types.

This is a node for Node-RED to scrape optimizer data from your SolarEdge cloud. You'll need your login data (username, password) and your site ID.

## Installation

Build the archive with `npm ci` and `npm pack` in the source directory. Copy it to your Node-RED user directory and run the following command there.

```
npm install ./node-red-contrib-solaredge-optimizers-tfx-0.8.2.tgz
```

## Outputs

Choose InfluxDB and Array independently for every parameter. Select both to share the same request. The header checkboxes select all parameters in one column. Lifetime Energy has its own pair of checkboxes.

1. InfluxDB 3 Line Protocol in `msg.payload`.
2. An array of records in `msg.payload`, grouped by device and Unix timestamp in milliseconds.

**Migration to 0.8.2** – Existing InfluxDB column names and custom aliases are retained. Update array consumers to read the shared names below. Both ports use the same normalized panel names and serial number rules. Previously saved selections remain independent, so check both columns, especially identifier.

```json
[{"measurement":"SolarEdgeOptimizer","fields":{"power":0,"type":"INVERTER"},"tags":{"description":"Inverter 1","serialNumber":"ABC-12"},"timestamp":1798342800000}]
```

With matching selections (including Lifetime Energy), both outputs share one set of points. Output 1 converts milliseconds to nanoseconds. Both keep finite numbers, including zero, and nonblank single-line strings. Numeric strings remain strings. Use consistent field types in InfluxDB. Missing values, invalid timestamps, non-finite numbers and multiline strings are skipped. Rows without valid fields are omitted.

Empty outputs remain silent. InfluxDB wiring stays on port 1. When upgrading from raw mode in 0.7.x, move the existing wire to port 2 before deploying. Request errors go to Catch.

## Device Information

Each device tab has separate selection boxes and one shared Alternative name per key. Clear a name to use the native key. The editor pre-fills the existing InfluxDB names unless you already set an alias.

| Native key | Alternative name | Role on both outputs |
| --- | --- | --- |
| deviceName | description | tag |
| deviceId | serialNumber | tag except for SITE, STRING and zero or missing IDs |
| itemType | type | string field |
| identifier | | optional tag, off by default |

For the SolarEdgeOptimizer table, retain the OPTIMIZER alias `output_power` → `power`. Leave `output_voltage`, `panel_voltage`, `panel_current`, `temperature` and INVERTER/STRING `power` unchanged.

Keep at least one unique identifying tag per output and type. The editor warns when clearing the last one. Type alone is insufficient. Missing, zero or ambiguous device identities suppress the affected batch with a warning. The check is per response, so prefer stable device IDs across requests. Changing InfluxDB tags may create new series.

## Usage

Select a device type and check at least one parameter in its tab. Selecting a type alone does not request any measurements.

### solaredge-custom-analysis-scraper-tfx Node

This node collects data from the same API as SolarEdge's "Custom Analysis" page (`/services/cni/ui-api/.../generate-chart`). It supports a **configurable measurement interval** - the diagram-page API always returns a fixed resolution per data type (5 or 15 minutes for a single day).

The trade-off: this API uses a different metric-naming scheme than the diagram page (e.g. `active_power` instead of `AC_PRODUCTION_POWER`), and a few parameters available on the diagram page have no equivalent here - site-level power values, inverter consumption, `KWH_KWP_RATIO`, and battery charge/discharge power.

Enter your SolarEdge username, password and site ID. Available options include the following.

- **Measurement Interval**: Resolution of the returned time series - **5 minutes**, **15 minutes**, **1 hour** or **1 day**.
- On output 1, msg.payload is a newline-separated Line Protocol string instead of the previous batch array. Each device and measurement time produces one line with a UTC Unix timestamp in nanoseconds. Use nanosecond precision and bypass any existing array converter. All six device types have optional output names beside the parameters. Leave a field blank for the original name (including output_power). Names must be unique within each device type. Custom names apply to both outputs. API requests always use native names. Default tags are description and optional serialNumber (device ID only, never for SITE or STRING). The type is a string field. Optimizer 1.0.1 becomes Panel 1.0.01. msg.source is Optimizers and msg.debug contains input, output and sample. No valid values means no message.

**Query range** selects 1–23 hours or 1–14 days. The default for new and existing flows without a selection is one hour, or one day for daily measurements. The window ends at the most recent UTC interval boundary. For example, at 12:02 UTC a one-hour query with five-minute measurements covers 11:00 up to 12:00 exclusive. The node status shows completion time in the Node-RED host time zone, including failed attempts. Explicit dates override the window. To fetch past data, e.g. to fill gaps after a database outage, set these optional properties on the incoming message:

- `msg.startDate`: first UTC calendar day, as `YYYY-MM-DD`. Without `msg.endDate`, data is fetched from this day until today.
- `msg.endDate`: last UTC calendar day (inclusive), as `YYYY-MM-DD`. Without `msg.startDate`, only this day is fetched.

An example flow is provided in [examples/customAnalysisScraperBackfillExample.json](./examples/customAnalysisScraperBackfillExample.json).

**Resolution** (as of October 2026): The selected Measurement Interval is kept for any range length. SolarEdge limits how many days one request may cover (e.g. 14 days for optimizer data at hourly or finer interval) and silently returns coarser data for some longer requests, so the node splits ranges into requests of at most 14 days. Exception: meter values always come in 15 minute steps, whatever interval is selected. Optimizer data is available in 5 minute steps here, while the diagram-page API only offers 15 minutes.

**History** (as of October 2026): Optimizer and string data is available for the last 90 days (at any interval), the other types for the last 2 years at 5 minute / 15 minute / 1 hour interval. Daily inverter values go back further (tested back to 2022). Older data is rejected with an error message that names the current limit.

Resolution and history are set by SolarEdge and may change.

Fetching a range that overlaps data already in InfluxDB does not create duplicates: InfluxDB identifies a point by measurement, tags and timestamp, so the existing point is simply overwritten with the same values. Keep in mind:

- **Use the same Measurement Interval** as for your regular data, or a separate InfluxDB measurement name per interval. 15 minute, hourly and daily timestamps coincide with some 5 minute timestamps, so backfilling with a different interval into the same measurement overwrites those points with aggregated values.
- Renaming a device in SolarEdge changes the `description` tag and therefore starts a new series.

## Sources / Credits

The scraping code from the layout page is based on this [gist](https://gist.github.com/cooldil/0b2c5ee22befbbfcdefd06c9cf2b7a98) and translated from Python to JavaScript.
The scraping for the additional information for the optimizer-node was inspired by the youtube video of [meintechblog.de](https://meintechblog.de/2023/09/08/solaredge-pv-leistung-auf-panelebene-selbst-mitloggen-und-per-grafana-visualisieren/)

Credits to [@waltterli](https://github.com/waltterli) for finding a way to collect the data from the diagram page. This node would not exist without you :).

## License

MIT

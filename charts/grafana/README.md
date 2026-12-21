# Grafana

Helm chart wrapper for [grafana-community/grafana](https://github.com/grafana-community/helm-charts/tree/main/charts/grafana).

Grafana moved the open-source chart to `grafana-community`; the copy in `grafana/helm-charts`
stopped receiving releases at 10.5.15 on 2026-01-30. This wrapper follows the community chart,
as `charts/loki` does.

Provides dashboards, visualization, and unified alerting (Grafana Alerting replaces Alertmanager).

## Pre-configured datasources
- **Prometheus** – `http://prometheus-server.monitoring.svc.cluster.local`
- **Loki** – `http://loki.monitoring.svc.cluster.local:3100`

### Scaleway Cockpit

The `Scaleway | ...` alert rules watch the size of an Object Storage bucket. They read Scaleway's
own metrics from [Cockpit](https://www.scaleway.com/en/docs/cockpit/), queried directly instead
of being copied into Prometheus. The data source has the uid `scaleway-cockpit` and goes into
`platform/values.yaml`, because its URL identifies the account:

```yaml
grafana:
  grafana:
    datasources:
      scaleway.yaml:
        apiVersion: 1
        datasources:
          - name: Scaleway Cockpit
            type: prometheus
            uid: scaleway-cockpit
            url: https://<data-source-id>.metrics.cockpit.<region>.scw.cloud/prometheus
            access: proxy
            jsonData:
              httpHeaderName1: X-Token
              timeInterval: 1m
            secureJsonData:
              httpHeaderValue1: $SCALEWAY_COCKPIT_TOKEN
```

The dashboard `Scaleway Object Storage` shows size, estimated cost and traffic from the same
source.

The token needs only the permission to query metrics. It comes from the vault through
`secrets/mapping.yaml` as an environment variable of the Grafana container.

## Dashboards

JSON files in `files/dashboards/` are provisioned into the folder `Storage` and are read-only in
the UI. Dashboards created in the UI are kept in Grafana's database on the volume.

## Alerting (ntfy)

After deployment, configure ntfy as a contact point in Grafana UI:

1. Go to **Alerting → Contact points → Add contact point**
2. Type: **Webhook**
3. URL: `http://ntfy.ntfy.svc.cluster.local/<your-topic>`
4. HTTP Method: `POST`

## Configuration

| Key | Default | Description |
|-----|---------|-------------|
| `config.adminUser` | `admin` | Grafana admin username |
| `config.adminPassword` | `changeme` | Override in `platform/values.yaml`! |
| `config.ingress.hosts` | `grafana.example.com` | Ingress hostname |
| `config.persistence.size` | `2Gi` | PVC size (Longhorn) |
| `config.grafana\.ini.server.root_url` | `https://grafana.example.com` | Public URL |

Override values in `platform/values.yaml` (gitignored).

## Schema

The chart's `values.schema.json` enables IDE validation and autocompletion for `values.yaml`. It is generated from the TypeScript type definitions in `values.schema.ts` using [`ts-json-schema-generator`](https://github.com/vega/ts-json-schema-generator).

To regenerate after modifying `values.schema.ts`:

```bash
npm run generate:grafana
```

Or regenerate all schemas at once:

```bash
npm run generate:all
```

# Platform Chart

The `platform` chart is an umbrella Helm chart that combines all individual charts into a single deployable unit. It manages namespaces, shared resources, and orchestrates the deployment of all services.

## Features

- Single deployment command for entire platform
- Centralized configuration
- Shared resources (namespaces, storage classes, cluster issuers)
- Conditional service deployment
- Encrypted GFS backups with Velero

## Structure

```
platform/
├── Chart.yaml                  # Dependencies definition
├── values.yaml                 # Your configuration (gitignored)
├── charts/                     # Downloaded dependencies
└── templates/
    ├── clusterissuer.yaml      # Let's Encrypt configuration
    ├── namespace.yaml          # Namespace definitions
    ├── pre-delete-hook.yaml    # Cleanup hook
    ├── secret.yaml             # DNS provider credentials
    ├── storageclass.yaml       # Longhorn storage class
    ├── velero-credentials.yaml # S3 credentials per Velero target
    └── volumesnapshotclass.yaml # CSI snapshot class backed by Longhorn
```

## Dependencies

| Chart | Version | Condition |
|-------|---------|-----------|
| cert-manager-dns-lexicon-webhook | 1.0.0 | `cert-manager-dns-lexicon-webhook.enabled` |
| longhorn | 1.0.0 | `longhorn.enabled` |
| metallb | 1.0.0 | `metallb.enabled` |
| traefik | 1.0.0 | `traefik.enabled` |
| snapshot-controller | 1.0.0 | `snapshot-controller.enabled` |
| rustfs | 1.0.0 | `rustfs.enabled` |
| velero | 1.0.0 | `velero.enabled` |
| homepage | 1.0.0 | `homepage.enabled` |
| adguard | 1.1.0 | `adguard.enabled` |
| ntfy | 1.0.0 | `ntfy.enabled` |
| actual | 1.0.0 | `actual.enabled` |
| paperless | 1.0.0 | `paperless.enabled` |
| home-assistant | 1.0.0 | `home-assistant.enabled` |
| mealie | 1.0.0 | `mealie.enabled` |
| prometheus | 1.0.0 | `prometheus.enabled` |
| grafana | 1.0.0 | `grafana.enabled` |
| loki | 1.0.0 | `loki.enabled` |
| alloy | 1.0.0 | `alloy.enabled` |
| blackbox-exporter | 1.0.0 | `blackbox-exporter.enabled` |
| external-services | 1.0.0 | `external-services.enabled` |

## Installation

### 1. Update Dependencies

The wrapper charts under `charts/` pull their upstream charts in as archives, and the umbrella
bundles the wrappers. Both levels are ignored by git, so a fresh clone has neither. Vendor every
chart first, then the umbrella; the other way round, the umbrella bundles wrappers without their
upstream charts, and the render fails with a nil pointer inside a wrapper's template:

```bash
for chart in charts/*/; do helm dependency update "$chart"; done
helm dependency update platform/
```

### 2. Create values.yaml

Create `platform/values.yaml` with your configuration:

```yaml
# Enable/disable services
adguard:
  enabled: true

homepage:
  enabled: true

ntfy:
  enabled: true

actual:
  enabled: true

longhorn:
  enabled: true

cert-manager-dns-lexicon-webhook:
  enabled: true

# Cluster Issuer for Let's Encrypt
clusterIssuer:
  enabled: true
  name: lets-encrypt
  email: your-email@example.com
  # ... more config
```

### 3. Install

The release lives in its own `platform` namespace. Components whose upstream chart has
no `namespaceOverride` (the snapshot controller, later Velero and RustFS) deploy into the
release namespace, which is why it must not be `default`.

```bash
scripts/helm-platform install --create-namespace
```

The namespace is created outside the chart on purpose: `templates/namespace.yaml` must not
own the namespace that holds the release history. `--create-namespace` has Helm create it
without making it part of the release; `kubectl create namespace platform` beforehand does the
same.

### 4. Upgrade

```bash
scripts/helm-platform upgrade
```

### 5. Uninstall

```bash
helm uninstall platform -n platform
```

## Secrets

Credentials are not part of `values.yaml`. They are stored in a Bitwarden organization
(bitwarden.com, a self-hosted Bitwarden server or Vaultwarden) and read with the
[`bw` CLI](https://bitwarden.com/help/cli/) each time Helm runs. This uses the regular password
vault, not the separate Bitwarden Secrets Manager product, so it works with every server that
implements the vault API. The pieces:

- [`secrets/mapping.yaml`](../secrets/mapping.yaml) mirrors the structure of `values.yaml` and
  names, for every secret value, the vault item (by its exact name) and the field to take:
  `username`, `password`, `notes`, or a custom field.
- [`scripts/secrets-values`](../scripts/secrets-values) resolves the mapping and prints the
  result as a values file. It fails without output if an item is missing, a name is ambiguous,
  or a field is empty, so Helm never sees a partial set.
- [`scripts/helm-platform`](../scripts/helm-platform) runs `helm install`, `upgrade` or
  `template` with `values.yaml` first and the secrets second, passed on stdin. Nothing is
  written to disk, and the secrets win over anything left in `values.yaml`.

Always deploy through the wrapper. A plain `helm upgrade -f platform/values.yaml` deploys the
charts' placeholder credentials (Grafana's `changeme`, for instance) where a chart does not
mark the value as required.

### Vault Setup

The CLI logs in as a dedicated user that is a member of only the organization holding these
items. An unlocked session of that user can decrypt nothing else, so the vault cache on the
server and the session key in its shell expose only the platform's credentials.

1. Create an organization and a collection for the platform's items.
2. Create a separate user, invite it to the organization with access to that collection only,
   and confirm it as a member (until then it cannot decrypt the organization's items).
3. Create one *Login* item per service, named as in `secrets/mapping.yaml`. Login credentials
   go in username and password; other values go in hidden custom fields named exactly as in the
   mapping.
4. Log the CLI in as that user (`@bitwarden/cli` is a dev dependency, see `npm install`):

```bash
npx bw config server https://<server>   # skip for bitwarden.com
npx bw login
```

### Deploying

```bash
export BW_SESSION=$(npx bw unlock --raw)
scripts/helm-platform upgrade --dry-run=server   # optional preview
scripts/helm-platform upgrade
npx bw lock
```

The wrapper syncs the vault first, so a change made in another client takes effect without
further steps.

### Personal files

`values.yaml` holds no credentials but is still kept out of git, because its domains and
addresses identify the installation. The same goes for the playbook's
`ansible/host_vars/odroid.yml`. A rebuild needs both, so the vault keeps a copy of each:
[`scripts/personal-files`](../scripts/personal-files) stores every file as the only attachment
of a secure note (`odroid-platform-values`, `odroid-host-vars`). It creates a missing note
next to the platform's credentials, in the organization and collections of the items named in
`secrets/mapping.yaml`.

```bash
export BW_SESSION=$(npx bw unlock --raw)
scripts/personal-files push     # after changing either file
scripts/personal-files pull     # on a fresh clone; --force overwrites local files that differ
npx bw lock
```

The script prints only the file name and what happened to it (`unchanged`, `updated`,
`written`, ...), never the contents. `pull` writes the files with mode `0600`.

`pull` also restores the machine's SSH key, used to push to GitHub, from an item of
Bitwarden's SSH key type named `odroid-ssh-key`. It writes the key pair to `~/.ssh`, named
after the key type (`id_ed25519`, ...), so ssh finds it without any configuration. The item is
maintained in Bitwarden itself: generate or import the key there and register its public key
with GitHub. `push` does not touch it, and without the item `pull` skips the key.

Attachments need a server that allows them. Vaultwarden always does; on bitwarden.com they
require a paid plan. The CLI user needs edit access to the collection.

## Configuration

### Namespaces

The platform chart creates dedicated namespaces for each service in `templates/namespace.yaml`:

| Namespace | Service |
|-----------|--------|
| `platform` | Release namespace: snapshot controller and every component without a namespace override (created outside the chart) |
| `longhorn` | Distributed storage |
| `homepage` | Dashboard |
| `adguard` | DNS ad-blocker |
| `ntfy` | Push notifications |
| `actual` | Personal finance manager |
| `paperless` | Document archive |
| `home-assistant` | Home automation |
| `mealie` | Recipes and meal planning |
| `monitoring` | Prometheus, Grafana, Loki, Alloy, blackbox exporter |
| `network` | Ingress controller (Traefik, `traefik.namespaceOverride`) and Ingresses for devices outside the cluster (external-services) |

> **Important:** Each sub-chart requires `namespaceOverride` to be set in your `values.yaml` to deploy into these namespaces. Without it, charts deploy into the release namespace `platform` (except Longhorn, which defaults to `longhorn-system`).

```yaml
adguard:
  enabled: true
  namespaceOverride: adguard

homepage:
  enabled: true
  namespaceOverride: homepage

ntfy:
  enabled: true
  namespaceOverride: ntfy

actual:
  enabled: true
  namespaceOverride: actual

paperless:
  enabled: true
  namespaceOverride: paperless

# ... more config
```

### Monitoring

All monitoring components share the `monitoring` namespace:

```yaml
prometheus:
  enabled: true
  namespaceOverride: monitoring
  config:
    server:
      retention: 15d
      persistentVolume:
        size: 10Gi
        storageClass: longhorn-retain

grafana:
  enabled: true
  namespaceOverride: monitoring
  config:
    adminUser: admin
    adminPassword: "your-secure-password"
    ingress:
      enabled: true
      annotations:
        cert-manager.io/cluster-issuer: lets-encrypt
      hosts:
        - grafana.example.com
      tls:
        - secretName: grafana-tls
          hosts:
            - grafana.example.com
    grafana.ini:
      server:
        root_url: https://grafana.example.com

loki:
  enabled: true
  namespaceOverride: monitoring
  config:
    singleBinary:
      persistence:
        size: 10Gi
        storageClass: longhorn-retain

alloy:
  enabled: true
  namespaceOverride: monitoring

blackbox-exporter:
  enabled: true
  prometheus-blackbox-exporter:
    namespaceOverride: monitoring
```

The blackbox exporter only runs probes that Prometheus asks for; its targets are scrape
jobs in the Prometheus values (see [charts/blackbox-exporter](../charts/blackbox-exporter/README.md#probe-targets)).

> **Tip:** After deploying, configure ntfy as a Grafana Alerting contact point:
> Alerting → Contact points → Add → Webhook → `http://ntfy.ntfy.svc.cluster.local/<topic>`
  enabled: true
  config:
    namespaceOverride: longhorn
```

> **Note:** For Longhorn, the `namespaceOverride` is set under `config` due to the chart alias structure.

### ClusterIssuer

Configure Let's Encrypt with DNS-01 challenge:

```yaml
clusterIssuer:
  enabled: true
  name: lets-encrypt
  email: admin@example.com
  server: https://acme-v02.api.letsencrypt.org/directory  # Production
  # server: https://acme-staging-v02.api.letsencrypt.org/directory  # Staging
  webhook:
    groupName: acme.example.com
    provider: hetzner  # Your DNS provider
    ttl: 120
  secret:
    name: dns-credentials
    namespace: cert-manager
    auth_username: <api-key>
    auth_password: <api-secret>
```

### Storage Class

A `longhorn-retain` storage class is created with:
- `Retain` reclaim policy (data preserved on PVC deletion)
- Single replica (suitable for single-node setup)
- Volume expansion enabled

### Backups

Velero backs up every PVC labelled `odroid/backup-policy` (`gfs` or `weekly`). See
[Backups](#backups-1) below and the [Velero chart](../charts/velero/README.md).

## Example values.yaml

```yaml
# =============================================================================
# Cluster Issuer - Let's Encrypt
# =============================================================================
clusterIssuer:
  enabled: true
  name: lets-encrypt
  email: admin@example.com
  server: https://acme-v02.api.letsencrypt.org/directory
  webhook:
    groupName: acme.example.com
    provider: hetzner
    ttl: 120
  secret:
    name: hetzner-dns-credentials
    namespace: cert-manager
    auth_username: "your-api-token"
    auth_password: ""

# =============================================================================
# cert-manager DNS Lexicon Webhook
# =============================================================================
cert-manager-dns-lexicon-webhook:
  enabled: true
  groupName: acme.example.com

# =============================================================================
# Longhorn - Distributed Storage
# =============================================================================
longhorn:
  enabled: true
  config:
    defaultSettings:
      defaultReplicaCount: 1
    ingress:
      enabled: true
      host: longhorn.example.com

# =============================================================================
# AdGuard Home - DNS Ad Blocker
# =============================================================================
adguard:
  enabled: true
  hostNetwork: true
  persistence:
    conf:
      size: 50Mi
      storageClass: longhorn-retain
    work:
      size: 1Gi
      storageClass: longhorn-retain
  ingress:
    enabled: true
    annotations:
      cert-manager.io/cluster-issuer: lets-encrypt
    hosts:
      - host: adguard.example.com
        paths:
          - path: /
            pathType: Prefix
    tls:
      - secretName: adguard-tls
        hosts:
          - adguard.example.com

# =============================================================================
# Homepage - Dashboard
# =============================================================================
homepage:
  enabled: true
  env:
    - name: HOMEPAGE_ALLOWED_HOSTS
      value: "home.example.com"
  configMap:
    enable: true
    data:
      allowedHosts: home.example.com
      kubernetes.yaml: |
        mode: cluster
      # ... more config
  ingress:
    enabled: true
    annotations:
      cert-manager.io/cluster-issuer: lets-encrypt
    hosts:
      - host: home.example.com
        paths:
          - path: /
            pathType: Prefix
    tls:
      - secretName: homepage-tls
        hosts:
          - home.example.com

# =============================================================================
# ntfy - Push Notifications
# =============================================================================
ntfy:
  enabled: true
  configMap:
    enable: true
    data:
      server.yml: |
        base-url: https://ntfy.example.com
        behind-proxy: true
  ingress:
    enabled: true
    annotations:
      cert-manager.io/cluster-issuer: lets-encrypt
    hosts:
      - host: ntfy.example.com
        paths:
          - path: /
            pathType: Prefix
    tls:
      - secretName: ntfy-tls
        hosts:
          - ntfy.example.com

# =============================================================================
# Monitoring Stack
# =============================================================================
prometheus:
  enabled: true
  namespaceOverride: monitoring
  config:
    server:
      retention: 15d
      persistentVolume:
        size: 10Gi
        storageClass: longhorn-retain

grafana:
  enabled: true
  namespaceOverride: monitoring
  config:
    adminUser: admin
    adminPassword: "your-secure-password"
    ingress:
      enabled: true
      annotations:
        cert-manager.io/cluster-issuer: lets-encrypt
      hosts:
        - grafana.example.com
      tls:
        - secretName: grafana-tls
          hosts:
            - grafana.example.com
    grafana.ini:
      server:
        root_url: https://grafana.example.com

loki:
  enabled: true
  namespaceOverride: monitoring
  config:
    singleBinary:
      persistence:
        size: 10Gi
        storageClass: longhorn-retain

alloy:
  enabled: true
  namespaceOverride: monitoring
```

### Start with Staging

Use Let's Encrypt staging server first to avoid rate limits:

```yaml
clusterIssuer:
  server: https://acme-staging-v02.api.letsencrypt.org/directory
```

### Selective Deployment

Deploy only specific services:

```yaml
adguard:
  enabled: true
homepage:
  enabled: false
ntfy:
  enabled: false
longhorn:
  enabled: true
```

### Debug Installation

```bash
# Dry run
helm install --dry-run --debug platform ./platform -n platform -f platform/values.yaml

# Template rendering
helm template platform ./platform -n platform -f platform/values.yaml
```

## Troubleshooting

### Check Deployment Status

```bash
helm status platform -n platform
helm get all platform -n platform
```

### View All Resources

```bash
kubectl get all -A | grep -E "(adguard|homepage|ntfy|longhorn)"
```

### Check Logs

```bash
# AdGuard
kubectl logs -n adguard deployment/adguard

# Homepage
kubectl logs -n homepage deployment/homepage

# ntfy
kubectl logs -n ntfy deployment/ntfy
```

## Backups

**Velero** snapshots the labelled PVCs through the `longhorn-snapshot`
`VolumeSnapshotClass` (`templates/volumesnapshotclass.yaml`) and uploads them with Kopia,
encrypted, to [RustFS](../charts/rustfs/README.md). RustFS keeps its data on the same disk as
the volumes, so it covers mistakes but not a dead disk. For that, enable the external S3
target of the [Velero chart](../charts/velero/README.md#targets).

Longhorn's own backup target and recurring jobs were retired in favour of Velero:
Longhorn backups are unencrypted, and the NFS share they went to lived on the same NVMe
as the volumes.

## Schema

The chart's `values.schema.json` enables IDE validation and autocompletion for `values.yaml`. It is generated from the TypeScript type definitions in `values.schema.ts` using [`ts-json-schema-generator`](https://github.com/vega/ts-json-schema-generator).

To regenerate after modifying `values.schema.ts`:

```bash
npm run generate:platform
```

Or regenerate all schemas (including all sub-charts) at once:

```bash
npm run generate:all
```

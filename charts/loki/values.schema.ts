type LokiDeploymentMode = "SingleBinary" | "SimpleScalable" | "Distributed";
type StorageType = "filesystem" | "s3" | "gcs" | "azure" | "swift";
type StoreType = "tsdb" | "boltdb-shipper";
type SchemaVersion = "v11" | "v12" | "v13";

/** Storage size @pattern ^[0-9]+(Mi|Gi|Ti)$ */
type StorageSize = string;

// Keys the upstream chart leaves empty are null in its defaults. Helm 3.20 and
// later keep those nulls when merging values and validate them, so such keys
// must accept null and must be listed even when this wrapper never sets them.

// ---------------------------------------------------------------------------
// Shared base for all Loki component configs
// ---------------------------------------------------------------------------
interface LokiComponentBase {
  /**
   * @asType integer
   * @minimum 0
   */
  replicas?: number;
  autoscaling?: object;
  resources?: object;
  image?: object;
  annotations?: { [key: string]: string };
  podAnnotations?: { [key: string]: string };
  podLabels?: { [key: string]: string };
  labels?: { [key: string]: string };
  selectorLabels?: { [key: string]: string };
  serviceAnnotations?: { [key: string]: string };
  serviceLabels?: { [key: string]: string };
  service?: object;
  serviceType?: string;
  appProtocol?: string | object;
  trafficDistribution?: string;
  nodeSelector?: { [key: string]: string };
  tolerations?: object[];
  affinity?: object;
  topologySpreadConstraints?: object[];
  hostAliases?: object[];
  hostUsers?: boolean | string | null;
  dnsConfig?: object;
  extraArgs?: object | string[];
  extraEnv?: object[];
  extraEnvFrom?: object[];
  extraVolumes?: object[];
  extraVolumeMounts?: object[];
  extraContainers?: object[];
  initContainers?: object[];
  lifecycle?: object;
  /**
   * @asType integer
   */
  terminationGracePeriodSeconds?: number;
  podManagementPolicy?: string;
  persistence?: object;
  priorityClassName?: string | null;
  /** Command to run instead of the image's entrypoint */
  command?: string | null;
  livenessProbe?: object;
  readinessProbe?: object;
  startupProbe?: object;
  /** Deploy this component at all */
  enabled?: boolean;
  /** Workload kind -- Deployment or StatefulSet */
  kind?: string;
  strategy?: object;
  resizePolicy?: object[];
  podDisruptionBudget?: object;
  /** Scale on Loki metrics via KEDA instead of a plain HPA */
  kedaAutoscaling?: object;
  serviceAccount?: object;
  /** Job that recreates the StatefulSet when an immutable field changes */
  statefulSetRecreateJob?: object;
  automountServiceAccountToken?: boolean;
  fullnameOverride?: string | null;
  maxUnavailable?: number | string | null;
  /** Mount the config-reloading sidecar; a bare true takes the chart defaults */
  sidecar?: boolean | object;
}

// ---------------------------------------------------------------------------
// Schema config
// ---------------------------------------------------------------------------
interface SchemaIndex {
  prefix?: string;
  period?: string;
}

interface SchemaConfig {
  /** Date from which this schema applies (YYYY-MM-DD) */
  from?: string;
  store?: StoreType;
  object_store?: StorageType;
  schema?: SchemaVersion;
  index?: SchemaIndex;
}

// ---------------------------------------------------------------------------
// Loki storage config
// ---------------------------------------------------------------------------
interface LokiStorage {
  type?: StorageType;
  s3?: object;
  gcs?: object;
  azure?: object;
  swift?: object;
  filesystem?: object;
  object_store?: object;
  use_thanos_objstore?: boolean;
  bucketNames?: object;
}

// ---------------------------------------------------------------------------
// Loki app config (the nested `loki:` key)
// ---------------------------------------------------------------------------
interface LokiCommonConfig {
  path_prefix?: string;
  /**
   * @asType integer
   * @minimum 1
   */
  replication_factor?: number;
  compactor_grpc_address?: string;
}

interface LokiPatternIngester {
  enabled?: boolean;
}

interface LokiLimitsConfig {
  allow_structured_metadata?: boolean;
  volume_enabled?: boolean;
  retention_period?: string;
  /**
   * @asType integer
   */
  max_query_series?: number;
  reject_old_samples?: boolean;
  reject_old_samples_max_age?: string;
  max_cache_freshness_per_query?: string;
  split_queries_by_interval?: string;
  query_timeout?: string;
}

interface LokiAppConfig {
  /** Enable multi-tenancy */
  auth_enabled?: boolean;
  commonConfig?: LokiCommonConfig;
  storage?: LokiStorage;
  schemaConfig?: { configs?: SchemaConfig[] };
  pattern_ingester?: LokiPatternIngester;
  limits_config?: LokiLimitsConfig;
  rulerConfig?: object | null;
  // Image and pod config
  image?: object;
  annotations?: { [key: string]: string };
  podAnnotations?: { [key: string]: string };
  podLabels?: { [key: string]: string };
  serviceAnnotations?: { [key: string]: string };
  serviceLabels?: { [key: string]: string };
  /**
   * @asType integer
   */
  revisionHistoryLimit?: number;
  podSecurityContext?: object;
  containerSecurityContext?: object;
  enableServiceLinks?: boolean;
  dnsConfig?: object;
  // Config file options
  configStorageType?: string;
  configObjectName?: string;
  generatedConfigObjectName?: string;
  config?: string;
  structuredConfig?: object;
  // Clustering
  server?: object;
  memberlistConfig?: object;
  extraMemberlistConfig?: object;
  tenants?: object[];
  // Runtime
  runtimeConfig?: object;
  // Loki configuration sections (passed into templated config)
  query_scheduler?: object;
  storage_config?: object;
  compactor?: object;
  compactor_grpc_client?: object;
  analytics?: object;
  query_range?: object;
  querier?: object;
  ingester?: object;
  ingester_client?: object;
  block_builder?: object;
  index_gateway?: object;
  frontend?: object;
  frontend_worker?: object;
  distributor?: object;
  tracing?: object;
  bloom_build?: object;
  bloom_gateway?: object;
  operational_config?: object;
  // Probes
  livenessProbe?: object;
  readinessProbe?: object;
  startupProbe?: object;
  // Service
  service?: object;
  // Test schema
  useTestSchema?: boolean;
  testSchemaConfig?: object;
  // UI
  ui?: object;
  /** Logline index, queried by Loki 4.0 and later */
  logline?: {
    store?: {
      /** First date (YYYY-MM-DD) from which Loki trusts the logline index */
      min_date?: string | null;
    };
    query?: {
      /** Use the logline index in queries; needs a Loki 4.0 or later image */
      enabled?: boolean;
    };
    /** Extra arguments for every component that uses the logline index */
    extraArgs?: string[];
  };
}

// ---------------------------------------------------------------------------
// SingleBinary persistence
// ---------------------------------------------------------------------------
interface SingleBinaryPersistence {
  enabled?: boolean;
  size?: StorageSize;
  storageClass?: string;
  accessModes?: string[];
  annotations?: { [key: string]: string };
  labels?: { [key: string]: string };
  enableStatefulSetAutoDeletePVC?: boolean;
  enableStatefulSetRecreationForSizeChange?: boolean;
  whenDeleted?: string;
  whenScaled?: string;
  /** Extra fields merged into the generated PVC spec */
  dataVolumeParameters?: object;
  /** Label selector for binding to an existing PV */
  selector?: object | null;
}

// ---------------------------------------------------------------------------
// SingleBinary
// ---------------------------------------------------------------------------
interface SingleBinary extends LokiComponentBase {
  persistence?: SingleBinaryPersistence;
  targetModule?: string;
}

// ---------------------------------------------------------------------------
// Chunks/Results cache
// ---------------------------------------------------------------------------
interface MemcachedCache extends LokiComponentBase {
  enabled?: boolean;
  addresses?: string;
  /** @asType integer */
  port?: number;
  /** @asType integer */
  replicas?: number;
  /** @asType integer */
  allocatedMemory?: number;
  /** @asType integer */
  maxItemMemory?: number;
  /** @asType integer */
  connectionLimit?: number;
  writebackBuffer?: number;
  writebackParallelism?: number;
  writebackSizeLimit?: string;
  timeout?: string;
  defaultValidity?: string;
  /** @asType integer */
  batchSize?: number;
  /** @asType integer */
  parallelism?: number;
  suffix?: string;
  statefulStrategy?: object;
  podManagementPolicy?: string;
  extraExtendedOptions?: string | object[];
  l2?: object;
  /** CPU allocation in Kubernetes quantity form, e.g. "500m" */
  allocatedCPU?: string;
}

// ---------------------------------------------------------------------------
// Gateway
// ---------------------------------------------------------------------------
interface LokiGateway extends LokiComponentBase {
  metrics?: object;
  route?: object;
  enabled?: boolean;
  /** @asType integer */
  replicas?: number;
  /** @asType integer */
  containerPort?: number;
  verboseLogging?: boolean;
  deploymentStrategy?: object;
  podSecurityContext?: object;
  containerSecurityContext?: object;
  basicAuth?: object;
  /** User who may reach every tenant and the UI through the gateway */
  admin?: object;
  nginxConfig?: object;
  ingress?: object;
  /** Proxy that runs the gateway: nginx or envoy */
  type?: string;
  /** Extra configuration files mounted into the gateway */
  configs?: object;
  /** Image of the envoy gateway */
  envoy?: object;
  /** Configuration of the envoy gateway */
  envoyConfig?: object;
}

// ---------------------------------------------------------------------------
// Ingester (extends base with zone-aware replication)
// ---------------------------------------------------------------------------
interface LokiIngester extends LokiComponentBase {
  zoneAwareReplication?: object;
  maxUnavailable?: number | string;
  updateStrategy?: object;
  addIngesterNamePrefix?: boolean;
  rolloutGroupPrefix?: string | null;
}

// ---------------------------------------------------------------------------
// Write / Read / Backend (SimpleScalable)
// ---------------------------------------------------------------------------
interface LokiScalableComponent extends LokiComponentBase {
  targetModule?: string;
  legacyReadTarget?: boolean;
  extraVolumeClaimTemplates?: object[];
}

// ---------------------------------------------------------------------------
// Querier / Distributor / QueryFrontend
// ---------------------------------------------------------------------------
interface LokiDistributorComponent extends LokiComponentBase {
  maxSurge?: number | string;
  loadBalancer?: object;
  /** Delay before shutdown so in-flight pushes drain */
  shutdownDelay?: number | string;
}

// ---------------------------------------------------------------------------
// QueryScheduler
// ---------------------------------------------------------------------------
interface LokiQueryScheduler extends LokiComponentBase {}

// ---------------------------------------------------------------------------
// IndexGateway / BloomGateway / Compactor
// ---------------------------------------------------------------------------
interface LokiIndexGateway extends LokiComponentBase {
  updateStrategy?: object;
}

// ---------------------------------------------------------------------------
// Full upstream values
// ---------------------------------------------------------------------------
interface LokiUpstream {
  /** Unused by the chart; lets a parent chart use `<alias>.enabled` as its condition */
  enabled?: boolean;
  kubeVersionOverride?: string | null;
  /** Global configuration */
  global?: object;
  nameOverride?: string | null;
  fullnameOverride?: string | null;
  /** Namespace override for the Loki deployment */
  namespaceOverride?: string | null;
  clusterLabelOverride?: string | null;
  imagePullSecrets?: object[];
  /** Labels put on every rendered object */
  commonLabels?: { [key: string]: string };
  /** Values merged into every component before its own settings apply */
  defaults?: object;
  podDisruptionBudget?: object;
  route?: object;
  "rollout-operator"?: object;
  /** Loki deployment mode */
  deploymentMode?: LokiDeploymentMode;
  /** Loki application configuration */
  loki?: LokiAppConfig;
  /** Enterprise configuration */
  enterprise?: object;
  /** SingleBinary mode configuration */
  singleBinary?: SingleBinary;
  // SimpleScalable components
  read?: LokiScalableComponent;
  write?: LokiScalableComponent;
  backend?: LokiScalableComponent;
  // Distributed components
  ingester?: LokiIngester;
  querier?: LokiDistributorComponent;
  queryFrontend?: LokiDistributorComponent;
  queryScheduler?: LokiQueryScheduler;
  distributor?: LokiDistributorComponent;
  compactor?: LokiIndexGateway;
  indexGateway?: LokiIndexGateway;
  bloomGateway?: LokiIndexGateway;
  bloomBuilder?: object;
  bloomPlanner?: object;
  ruler?: object;
  // Dedicated query path for rule evaluation
  rulerQuerier?: LokiComponentBase;
  rulerQueryFrontend?: LokiDistributorComponent;
  rulerQueryScheduler?: LokiQueryScheduler;
  patternIngester?: object;
  // Data object and logline index components (Distributed mode)
  dataobjBuilder?: LokiComponentBase;
  dataobjCompactionPlanner?: LokiComponentBase;
  dataobjCompactionWorker?: LokiComponentBase;
  loglineCompactor?: LokiComponentBase;
  loglineIndexBuilder?: LokiComponentBase;
  loglineScheduler?: LokiComponentBase;
  overridesExporter?: object;
  rollout_operator?: object;
  // Gateway
  gateway?: LokiGateway;
  enterpriseGateway?: object;
  // Caches
  chunksCache?: MemcachedCache;
  resultsCache?: MemcachedCache;
  memcached?: object;
  memcachedExporter?: object;
  // Ingress
  ingress?: object;
  /** Gateway API ListenerSets */
  listenerSet?: object;
  /** Built-in Promtail configuration */
  // Auth & RBAC
  serviceAccount?: object;
  rbac?: object;
  // Network
  networkPolicy?: object;
  memberlist?: object;
  // Observability
  monitoring?: object;
  sidecar?: object;
  // Other
  tableManager?: object;
  adminApi?: object;
  migrate?: object;
  test?: object;
  lokiCanary?: object;
}

export interface Values {
  /** Injected by Helm for sub-chart coordination */
  global?: object;
  /** Enable/disable this chart (used by platform condition) */
  enabled?: boolean;
  /** Loki upstream chart values (see https://github.com/grafana/loki/tree/main/production/helm/loki) */
  loki?: LokiUpstream;
}

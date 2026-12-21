type PullPolicy = "Always" | "IfNotPresent" | "Never";
type StorageAccessMode = "ReadWriteOnce" | "ReadOnlyMany" | "ReadWriteMany";
type DatasourceAccess = "proxy" | "direct";

/** @asType integer */
type IntegerType = number;

// Keys the upstream chart leaves empty are null in its defaults. Helm 3.20 and
// later keep those nulls when merging values and validate them, so such keys
// must accept null and must be listed even when this wrapper never sets them.

/** Storage size @pattern ^[0-9]+(Mi|Gi|Ti)$ */
type StorageSize = string;

interface GlobalConfig {
  /** Global Docker registry override */
  imageRegistry?: string | null;
  imagePullSecrets?: object[];
}

interface GrafanaRbac {
  create?: boolean;
  pspEnabled?: boolean;
  pspUseAppArmor?: boolean;
  /** Restrict RBAC to namespace scope */
  namespaced?: boolean;
  /** Namespaces to create the namespaced Role in */
  namespaces?: string[];
  useExistingRole?: string;
  useExistingClusterRole?: string;
  extraRoleRules?: object[];
  extraClusterRoleRules?: object[];
}

interface GrafanaServiceAccount {
  create?: boolean;
  name?: string | null;
  nameTest?: string | null;
  labels?: { [key: string]: string };
  annotations?: { [key: string]: string };
  automountServiceAccountToken?: boolean;
}

interface GrafanaPersistence {
  type?: string;
  enabled?: boolean;
  size?: StorageSize;
  storageClassName?: string;
  volumeName?: string;
  accessModes?: StorageAccessMode[];
  existingClaim?: string;
  extraPvcLabels?: object;
  finalizers?: string[];
  disableWarning?: boolean;
  /** What happens to the PVC when the workload is deleted or scaled down */
  persistentVolumeClaimRetentionPolicy?: object;
  inMemory?: { enabled?: boolean; sizeLimit?: string };
  lookupVolumeName?: boolean;
}

interface IngressTls {
  secretName?: string;
  hosts?: string[];
}

interface GrafanaIngress {
  enabled?: boolean;
  ingressClassName?: string;
  annotations?: { [key: string]: string };
  labels?: { [key: string]: string };
  hosts?: string[];
  tls?: IngressTls[];
  path?: string;
  pathType?: string;
  extraPaths?: object[];
}

interface RouteMain {
  enabled?: boolean;
  apiVersion?: string;
  kind?: string;
  annotations?: { [key: string]: string };
  labels?: { [key: string]: string };
  hostnames?: string[];
  parentRefs?: object[];
  matches?: object[];
  filters?: object[];
  additionalRules?: object[];
  httpsRedirect?: boolean;
  /** Gateway API session persistence settings */
  sessionPersistence?: object;
  /** Gateway API request and backend timeouts */
  timeouts?: object;
}

interface GrafanaRoute {
  main?: RouteMain;
}

interface Datasource {
  name?: string;
  type?: string;
  uid?: string;
  url?: string;
  access?: DatasourceAccess;
  isDefault?: boolean;
  jsonData?: object;
  /** Write-only settings; reference an environment variable, never a literal secret */
  secureJsonData?: object;
}

interface DatasourceFile {
  /**
   * @asType integer
   */
  apiVersion?: number;
  datasources?: Datasource[];
}

interface GrafanaImage {
  /** Docker registry */
  registry?: string;
  repository?: string;
  tag?: string;
  sha?: string;
  pullPolicy?: PullPolicy;
  pullSecrets?: object[];
}

interface GrafanaImageBase {
  registry?: string;
  repository?: string;
  tag?: string;
  sha?: string;
  pullPolicy?: PullPolicy;
}

interface GrafanaAutoscaling {
  enabled?: boolean;
  /** @asType integer */
  minReplicas?: number;
  /** @asType integer */
  maxReplicas?: number;
  targetCPU?: string;
  targetMemory?: string;
  behavior?: object;
}

interface GrafanaService {
  enabled?: boolean;
  type?: string;
  ipFamilyPolicy?: string;
  ipFamilies?: string[];
  loadBalancerIP?: string;
  loadBalancerClass?: string;
  loadBalancerSourceRanges?: string[];
  /** @asType integer */
  port?: number;
  /** @asType integer */
  targetPort?: number;
  annotations?: { [key: string]: string };
  labels?: { [key: string]: string };
  portName?: string;
  appProtocol?: string;
  sessionAffinity?: string;
  /** Prefer endpoints in the caller's own zone */
  trafficDistribution?: string;
}

interface GrafanaServiceMonitor {
  enabled?: boolean;
  path?: string;
  labels?: { [key: string]: string };
  interval?: string;
  scheme?: string;
  tlsConfig?: object;
  scrapeTimeout?: string;
  relabelings?: object[];
  metricRelabelings?: object[];
  basicAuth?: object;
  targetLabels?: string[];
}

interface GrafanaAdminSecret {
  /** Name of existing secret for admin credentials */
  existingSecret?: string;
  userKey?: string;
  passwordKey?: string;
}

interface GrafanaLdap {
  enabled?: boolean;
  existingSecret?: string;
  config?: string;
}

interface GrafanaSmtp {
  existingSecret?: string;
  userKey?: string;
  passwordKey?: string;
}

interface GrafanaNetworkPolicy {
  enabled?: boolean;
  ingress?: boolean;
  allowExternal?: boolean;
  explicitNamespacesSelector?: object;
  /** CIDR blocks allowed in addition to the namespace selector */
  explicitIpBlocks?: object[];
  egress?: {
    enabled?: boolean;
    blockDNSResolution?: boolean;
    ports?: object[];
    to?: object[];
  };
  /** Allow embedded NATS cluster traffic between Grafana pods; needs several replicas and an external database */
  natsCluster?: {
    enabled?: boolean;
    /** @asType integer */
    port?: number;
  };
}

interface GrafanaImageRenderer {
  enabled?: boolean;
  deploymentStrategy?: object;
  /** @asType integer */
  replicas?: number;
  autoscaling?: GrafanaAutoscaling;
  serverURL?: string;
  renderingCallbackURL?: string;
  image?: GrafanaImageBase & { pullSecrets?: object[] };
  env?: { [key: string]: string };
  envValueFrom?: object;
  serviceAccountName?: string;
  automountServiceAccountToken?: boolean;
  hostUsers?: boolean | null;
  securityContext?: object;
  containerSecurityContext?: object;
  podAnnotations?: { [key: string]: string };
  hostAliases?: object[];
  priorityClassName?: string;
  service?: object;
  serviceMonitor?: object;
  grafanaProtocol?: string;
  grafanaSubPath?: string;
  /** Path the renderer's probes hit */
  healthcheckPath?: string;
  /** Readiness probe of the renderer container; empty adds none */
  readinessProbe?: object;
  dnsConfig?: object;
  dnsPolicy?: string | null;
  progressDeadlineSeconds?: IntegerType | null;
  /** Secret holding the renderer token instead of setting it inline */
  existingSecret?: string;
  /** Renderer auth token; Grafana 13 requires one, the chart generates it if unset */
  token?: string;
  podPortName?: string;
  /** @asType integer */
  revisionHistoryLimit?: number;
  networkPolicy?: object;
  resources?: object;
  nodeSelector?: { [key: string]: string };
  tolerations?: object[];
  affinity?: object;
  extraConfigmapMounts?: object[];
  extraSecretMounts?: object[];
  extraVolumeMounts?: object[];
  extraVolumes?: object[];
}

interface GrafanaUpstream {
  global?: GlobalConfig;
  rbac?: GrafanaRbac;
  serviceAccount?: GrafanaServiceAccount;
  /**
   * Number of replicas
   * @asType integer
   * @minimum 1
   */
  replicas?: number;
  /** Create a headless service for the deployment */
  headlessService?: boolean;
  /** Auto-mount service account token on the pod */
  automountServiceAccountToken?: boolean;
  autoscaling?: GrafanaAutoscaling;
  podDisruptionBudget?: object;
  deploymentStrategy?: object;
  readinessProbe?: object;
  livenessProbe?: object;
  startupProbe?: object;
  image?: GrafanaImage;
  testFramework?: object;
  dnsPolicy?: string | null;
  dnsConfig?: object;
  hostUsers?: boolean | null;
  securityContext?: object;
  containerSecurityContext?: object;
  /** Enable creating the Grafana ConfigMap */
  createConfigmap?: boolean;
  extraConfigmapMounts?: object[];
  extraEmptyDirMounts?: object[];
  extraLabels?: { [key: string]: string };
  downloadDashboardsImage?: GrafanaImageBase;
  downloadDashboards?: object;
  podPortName?: string;
  gossipPortName?: string;
  annotations?: { [key: string]: string };
  podAnnotations?: { [key: string]: string };
  configMapAnnotations?: { [key: string]: string };
  podLabels?: { [key: string]: string };
  service?: GrafanaService;
  serviceMonitor?: GrafanaServiceMonitor;
  extraExposePorts?: object[];
  hostAliases?: object[];
  /** Ingress configuration */
  ingress?: GrafanaIngress;
  route?: GrafanaRoute;
  resources?: object;
  nodeSelector?: { [key: string]: string };
  tolerations?: object[];
  affinity?: object;
  topologySpreadConstraints?: object[];
  extraInitContainers?: object[];
  extraContainers?: string | object[];
  extraContainerVolumes?: object[];
  /** Persistence configuration */
  persistence?: GrafanaPersistence;
  initChownData?: object;
  /** Admin username */
  adminUser?: string;
  /** Admin password (override in platform/values.yaml!) */
  adminPassword?: string;
  admin?: GrafanaAdminSecret;
  /** Extra environment variables */
  env?: object;
  envValueFrom?: object;
  envFromSecret?: string;
  envRenderSecret?: object;
  envFromSecrets?: object[];
  envFromConfigMaps?: object[];
  enableServiceLinks?: boolean;
  extraSecretMounts?: object[];
  extraVolumeMounts?: object[];
  extraVolumes?: object[];
  lifecycleHooks?: object;
  /** List of Grafana plugins to install */
  plugins?: string[];
  /** Datasource provisioning configuration */
  datasources?: { [key: string]: DatasourceFile };
  alerting?: object;
  notifiers?: object;
  /** Dashboard provider configuration */
  dashboardProviders?: object;
  defaultCurlOptions?: string;
  /** Dashboard definitions */
  dashboards?: object;
  dashboardsConfigMaps?: { [key: string]: string };
  /** Grafana.ini configuration sections */
  "grafana.ini"?: object;
  ldap?: GrafanaLdap;
  shareProcessNamespace?: boolean;
  smtp?: GrafanaSmtp;
  /** Sidecar configuration for auto-discovery */
  sidecar?: object;
  /** Namespace override for the Grafana deployment */
  namespaceOverride?: string;
  /** @asType integer */
  revisionHistoryLimit?: number;
  imageRenderer?: GrafanaImageRenderer;
  networkPolicy?: GrafanaNetworkPolicy;
  /** VPA object for the grafana deployment */
  verticalPodAutoscaler?: object;
  /** `set` flags for the chart's shell snippets; distroless drops `x` by default */
  defaultShellOptions?: string;
  /** Derive GOMEMLIMIT from the container memory limit */
  goMemLimit?: object;
  /** Gateway API ListenerSet objects */
  listenerSet?: object;
  /** Pin bundled plugin versions by shadowing them with chart-managed copies */
  shadowBundledPlugins?: boolean;
  enableKubeBackwardCompatibility?: boolean;
  useStatefulSet?: boolean;
  /** Pod management of the StatefulSet; immutable once it exists, ignored for a Deployment */
  podManagementPolicy?: "OrderedReady" | "Parallel";
  extraObjects?: object[];
  assertNoLeakedSecrets?: boolean;
  priorityClassName?: string;
}

export interface Values {
  /** Injected by Helm for sub-chart coordination */
  global?: object;
  /** Enable/disable this chart (used by platform condition) */
  enabled?: boolean;
  /** Grafana upstream chart values (see https://github.com/grafana/helm-charts/tree/main/charts/grafana) */
  grafana?: GrafanaUpstream;
}

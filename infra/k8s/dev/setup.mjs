import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export function getNamespace(override = process.env.SIS_DEV_NAMESPACE) {
  const namespace = override || 'sis-dev';
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(namespace)) {
    throw new Error('SIS_DEV_NAMESPACE must be a valid Kubernetes namespace name.');
  }
  return namespace;
}
export function getNodeEnvironment(override = process.env.SIS_DEV_NODE_ENV) {
  const environment = override || 'development';
  if (!['development', 'production'].includes(environment)) {
    throw new Error('SIS_DEV_NODE_ENV must be development or production.');
  }
  return environment;
}
const namespace = getNamespace();
const nodeEnvironment = getNodeEnvironment();

export function getContext(override = process.env.SIS_DEV_KUBE_CONTEXT) {
  return override || 'docker-desktop';
}
const context = getContext();
const ownerLabel = 'sis-local.dev/setup';
const owner = 'sis-local-development';
const tag = '1d12c4ca2df7abdc2146c669296222d41cd52fc6';
const databases = ['identity', 'student-profile', 'enrollment', 'grades', 'audit', 'keycloak'];
const applications = databases.filter((name) => name !== 'keycloak');
const workloads = ['client', 'gateway', ...applications, 'nginx'];
const accounts = ['audit', 'client', 'enrollment', 'gateway', 'grades', 'identity', 'nginx', 'student-profile'];
const policies = ['gateway', 'identity', 'student-profile', 'enrollment', 'grades', 'audit'];
const policyFiles = Object.fromEntries(policies.map((name) => [
  name, `infra/istio/overlays/${name}/authorizationpolicy-${name}${name === 'gateway' ? '' : name === 'identity' ? '-allow-gateway' : '-allow-identity'}.yml`,
]));

function run(program, args, input) {
  const result = spawnSync(program, args, {
    cwd: root, input, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${program} failed: ${(result.stderr || result.stdout).trim()}`);
  }
  return result.stdout;
}

function kubectl(args, input) {
  return run('kubectl', ['--context', context, ...args], input);
}

function get(kind, name, namespaced = true) {
  const args = namespaced ? ['-n', namespace] : [];
  const output = kubectl([...args, 'get', kind, name, '--ignore-not-found', '-o', 'json']);
  return output.trim() ? JSON.parse(output) : null;
}

function create(object) {
  kubectl(['create', '-f', '-'], JSON.stringify(object));
  console.log(`Created ${object.kind}/${object.metadata.name}`);
}

function apply(items) {
  const input = JSON.stringify({ apiVersion: 'v1', kind: 'List', items });
  kubectl(['apply', '--dry-run=server', '-f', '-'], input);
  process.stdout.write(kubectl(['apply', '-f', '-'], input));
}

function object(kind, name, spec, extra = {}) {
  return { apiVersion: 'v1', kind, metadata: { name, namespace }, ...extra, ...(spec ? { spec } : {}) };
}

function decode(secret) {
  return Object.fromEntries(Object.entries(secret.data ?? {}).map(
    ([key, value]) => [key, Buffer.from(value, 'base64').toString('utf8')],
  ));
}

export function ensureSecret(api, name, expected, requiredKeys = Object.keys(expected)) {
  const existing = api.get('secret', name);
  if (existing) {
    const data = decode(existing);
    for (const key of requiredKeys) {
      if (!data[key] || (Object.hasOwn(expected, key) && data[key] !== expected[key])) {
        throw new Error(`Existing secret ${name} has a missing or inconsistent key ${key}; it was not changed.`);
      }
    }
    return data;
  }
  api.create(object('Secret', name, null, { type: 'Opaque', stringData: expected }));
  return expected;
}

export function ensurePersistentVolumeClaim(api, name) {
  if (!api.get('pvc', name)) {
    api.create(object('PersistentVolumeClaim', name, {
      accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '1Gi' } },
    }));
  }
}

export function checkNamespace(existing) {
  if (existing && existing.metadata.labels?.[ownerLabel] !== owner) {
    throw new Error(`Namespace ${namespace} already exists without the expected ownership label; refusing to modify it.`);
  }
  if (existing && existing.metadata.labels?.['istio-injection'] !== 'enabled') {
    throw new Error(`Namespace ${namespace} must have Istio sidecar injection enabled.`);
  }
}

function randomHex() {
  return randomBytes(24).toString('hex');
}

export function bootstrapSecret(api) {
  const existing = api.get('secret', 'sis-dev-bootstrap');
  if (existing) {
    const data = decode(existing);
    const keys = [...databases.map((name) => `db-${name}`), 'rabbitmq', 'admin', 'gateway',
      'identity-admin', 'password-grant', 'profile-key'];
    for (const key of keys) {
      if (!data[key]) throw new Error(`Existing sis-dev-bootstrap secret is missing ${key}; it was not changed.`);
    }
    return data;
  }
  const claims = [...databases.map((name) => `${name}-db-data`), 'rabbitmq-data'];
  const secretNames = [...databases.map((name) => `${name}-db-env`),
    ...applications.map((name) => `${name}-env`), 'rabbitmq-env', 'keycloak-env',
    'keycloak-realm', 'gateway-env'];
  if (claims.some((name) => api.get('pvc', name)) || secretNames.some((name) => api.get('secret', name))) {
    throw new Error('sis-dev-bootstrap is missing while development data or credentials exist; refusing to generate replacement credentials.');
  }
  const data = Object.fromEntries(databases.map((name) => [`db-${name}`, randomHex()]));
  for (const key of ['rabbitmq', 'admin', 'gateway', 'identity-admin', 'password-grant']) data[key] = randomHex();
  data['profile-key'] = randomBytes(32).toString('base64');
  return ensureSecret(api, 'sis-dev-bootstrap', data);
}

function service(name, port) {
  return object('Service', name, {
    selector: { app: name },
    ports: [{ name: port === 5432 || port === 5672 ? 'tcp' : 'http', port, targetPort: port }],
  });
}

function deployment(name, container, extraPod = {}) {
  return {
    apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name, namespace },
    spec: {
      replicas: 1, selector: { matchLabels: { app: name } },
      template: {
        metadata: { labels: { app: name }, annotations: { 'proxy.istio.io/config': '{"holdApplicationUntilProxyStarts":true}' } },
        spec: { containers: [container], ...extraPod },
      },
    },
  };
}

const envFrom = (name) => [{ secretRef: { name } }];
const persistentVolume = (name) => [{ name: 'data', persistentVolumeClaim: { claimName: `${name}-data` } }];

function infrastructure() {
  const items = [];
  for (const name of databases) {
    const db = `${name}-db`;
    items.push(service(db, 5432));
    items.push(deployment(db, {
      name: 'postgres', image: `9574/postgres:${tag}`, imagePullPolicy: 'IfNotPresent',
      ports: [{ containerPort: 5432 }], envFrom: envFrom(`${db}-env`),
      env: [{ name: 'PGDATA', value: '/var/lib/postgresql/data/pgdata' }],
      volumeMounts: [{ name: 'data', mountPath: '/var/lib/postgresql/data' }],
      readinessProbe: { exec: { command: ['pg_isready', '-U', 'sis_dev', '-d', 'sis_dev'] }, periodSeconds: 5 },
    }, { volumes: persistentVolume(db) }));
  }
  items.push(service('rabbitmq', 5672));
  items.push(deployment('rabbitmq', {
    name: 'rabbitmq', image: `9574/rabbitmq:${tag}`, imagePullPolicy: 'IfNotPresent',
    ports: [{ containerPort: 5672 }], envFrom: envFrom('rabbitmq-env'),
    volumeMounts: [{ name: 'data', mountPath: '/var/lib/rabbitmq' }],
    readinessProbe: { exec: { command: ['rabbitmq-diagnostics', '-q', 'check_running'] }, initialDelaySeconds: 15, periodSeconds: 10, timeoutSeconds: 10 },
  }, { volumes: persistentVolume('rabbitmq') }));
  items.push(service('keycloak', 8080));
  items.push(deployment('keycloak', {
    name: 'keycloak', image: `9574/keycloak:${tag}`, imagePullPolicy: 'IfNotPresent',
    args: ['start-dev', '--import-realm'], ports: [{ containerPort: 8080 }, { containerPort: 9000 }],
    envFrom: envFrom('keycloak-env'),
    volumeMounts: [{ name: 'realm', mountPath: '/opt/keycloak/data/import', readOnly: true }],
    startupProbe: { httpGet: { path: '/health/ready', port: 9000 }, periodSeconds: 10, failureThreshold: 60 },
    readinessProbe: { httpGet: { path: '/health/ready', port: 9000 }, periodSeconds: 10 },
  }, { volumes: [{ name: 'realm', secret: { secretName: 'keycloak-realm' } }] }));
  return items;
}

function expectedSecrets(credentials) {
  const secrets = {};
  for (const name of databases) {
    secrets[`${name}-db-env`] = {
      POSTGRES_USER: 'sis_dev', POSTGRES_PASSWORD: credentials[`db-${name}`], POSTGRES_DB: 'sis_dev',
    };
  }
  secrets['rabbitmq-env'] = { RABBITMQ_DEFAULT_USER: 'sis_dev', RABBITMQ_DEFAULT_PASS: credentials.rabbitmq };
  secrets['keycloak-env'] = {
    KC_DB: 'postgres', KC_DB_URL_HOST: 'keycloak-db', KC_DB_URL_DATABASE: 'sis_dev',
    KC_DB_USERNAME: 'sis_dev', KC_DB_PASSWORD: credentials['db-keycloak'],
    KC_BOOTSTRAP_ADMIN_USERNAME: 'sis_dev_admin', KC_BOOTSTRAP_ADMIN_PASSWORD: credentials.admin,
    KC_HEALTH_ENABLED: 'true',
  };
  for (const name of applications) {
    secrets[`${name}-env`] = {
      DATABASE_HOST: `${name}-db`, DATABASE_PORT: '5432', DATABASE_NAME: 'sis_dev',
      DATABASE_USER: 'sis_dev', DATABASE_PASSWORD: credentials[`db-${name}`],
      KEYCLOAK_BASE_URL: 'http://keycloak:8080', KEYCLOAK_REALM: 'sis',
      RABBITMQ_URL: `amqp://sis_dev:${credentials.rabbitmq}@rabbitmq:5672`,
    };
  }
  secrets['identity-env'].KEYCLOAK_ADMIN_CLIENT_SECRET = credentials['identity-admin'];
  secrets['identity-env'].KEYCLOAK_PASSWORD_GRANT_CLIENT_SECRET = credentials['password-grant'];
  secrets['student-profile-env'].STUDENT_PROFILE_FIELD_ENCRYPTION_KEY = credentials['profile-key'];
  secrets['grades-env'].ENROLLMENT_SERVICE_URL = 'http://enrollment:3005';
  secrets['gateway-env'] = {
    KEYCLOAK_BASE_URL: 'http://keycloak:8080', KEYCLOAK_REALM: 'sis',
    KEYCLOAK_INTROSPECTION_CLIENT_ID: 'sis-gateway', KEYCLOAK_INTROSPECTION_CLIENT_SECRET: credentials.gateway,
  };
  return secrets;
}

function ensureRealm(api, credentials) {
  const clientKeys = {
    'sis-gateway': 'gateway', 'sis-identity-admin': 'identity-admin',
    'sis-identity-password-grant': 'password-grant',
  };
  const existing = api.get('secret', 'keycloak-realm');
  const realm = existing
    ? JSON.parse(decode(existing)['realm.json'])
    : JSON.parse(readFileSync(path.join(root, 'infra/keycloak/realm-export.json'), 'utf8'));
  for (const [id, key] of Object.entries(clientKeys)) {
    const client = realm.clients?.find((entry) => entry.clientId === id);
    if (!client) throw new Error(`Keycloak realm is missing client ${id}.`);
    if (existing && client.secret !== credentials[key]) {
      throw new Error(`Existing keycloak-realm has inconsistent client ${id}; it was not changed.`);
    }
    client.secret = credentials[key];
  }
  if (!existing) api.create(object('Secret', 'keycloak-realm', null, {
    type: 'Opaque', stringData: { 'realm.json': JSON.stringify(realm) },
  }));
}

function ensureTls(api) {
  const existing = api.get('secret', 'nginx-certs');
  if (existing) {
    ensureSecret(api, 'nginx-certs', {}, ['dev.crt', 'dev.key']);
    return;
  }
  const gitOpenSsl = 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';
  const openssl = process.platform === 'win32' && existsSync(gitOpenSsl) ? gitOpenSsl : 'openssl';
  const dir = mkdtempSync(path.join(tmpdir(), 'sis-dev-tls-'));
  try {
    run(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30',
      '-subj', '/CN=localhost', '-keyout', path.join(dir, 'dev.key'), '-out', path.join(dir, 'dev.crt')]);
    ensureSecret(api, 'nginx-certs', {
      'dev.crt': readFileSync(path.join(dir, 'dev.crt'), 'utf8'),
      'dev.key': readFileSync(path.join(dir, 'dev.key'), 'utf8'),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function customizeTemplate(resource, environment = nodeEnvironment) {
  resource.metadata.namespace = namespace;
  if (resource.kind === 'AuthorizationPolicy') {
    for (const rule of resource.spec.rules ?? []) {
      for (const entry of rule.from ?? []) {
        if (entry.source?.principals) {
          entry.source.principals = entry.source.principals.map((principal) => principal.replace('/ns/sis/', `/ns/${namespace}/`));
        }
      }
    }
  }
  if (resource.kind === 'Service' && resource.metadata.name === 'nginx') resource.spec.type = 'ClusterIP';
  if (resource.kind === 'Deployment') {
    const name = resource.metadata.name;
    resource.spec.template.metadata.annotations = {
      ...resource.spec.template.metadata.annotations,
      'proxy.istio.io/config': '{"holdApplicationUntilProxyStarts":true}',
    };
    const container = resource.spec.template.spec.containers[0];
    if (name !== 'nginx') container.image = `9574/${name}:${tag}`;
    container.imagePullPolicy = 'IfNotPresent';
    const readiness = {
      client: ['/', 3000], gateway: ['/health', 3000], identity: ['/health', 3001],
      'student-profile': ['/health', 3002], enrollment: ['/health', 3005],
      grades: ['/health', 3003], nginx: ['/api/health', 80],
    }[name];
    if (readiness) {
      container.readinessProbe = {
        httpGet: { path: readiness[0], port: readiness[1] }, periodSeconds: 5, timeoutSeconds: 3,
      };
    }
    if (applications.includes(name)) {
      container.env = (container.env ?? []).filter((entry) => entry.name !== 'NODE_ENV');
      container.env.push({ name: 'NODE_ENV', value: environment });
      container.envFrom = envFrom(`${name}-env`);
    }
  }
  return resource;
}

function loadTemplates() {
  const files = [
    ...accounts.map((name) => `infra/istio/base/serviceaccount-${name}.yml`),
    ...workloads.flatMap((name) => [`infra/k8s/${name}/service.yml`, `infra/k8s/${name}/deployment.yml`]),
    ...policies.map((name) => policyFiles[name]),
  ];
  return files.map((file) => customizeTemplate(JSON.parse(
    kubectl(['create', '--dry-run=client', '--validate=false', '-o', 'json', '-f', file]),
  )));
}

function main() {
  const cluster = JSON.parse(kubectl(['config', 'view', '--minify', '-o', 'json']));
  const server = new URL(cluster.clusters[0].cluster.server);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(server.hostname)) {
    throw new Error('docker-desktop must point to a loopback Kubernetes API server.');
  }
  kubectl(['get', 'crd', 'authorizationpolicies.security.istio.io']);
  kubectl(['-n', 'istio-system', 'rollout', 'status', 'deployment/istiod', '--timeout=60s']);
  checkNamespace(get('namespace', namespace, false));
  if (!get('namespace', namespace, false)) {
    create({ apiVersion: 'v1', kind: 'Namespace', metadata: {
      name: namespace, labels: { 'istio-injection': 'enabled', [ownerLabel]: owner },
    } });
  }
  const api = { get, create };
  const credentials = bootstrapSecret(api);
  const secrets = expectedSecrets(credentials);
  for (const [name, data] of Object.entries(secrets)) ensureSecret(api, name, data);
  ensureRealm(api, credentials);
  ensureTls(api);
  for (const name of [...databases.map((entry) => `${entry}-db`), 'rabbitmq']) {
    ensurePersistentVolumeClaim(api, `${name}-data`);
  }
  const nginxConfig = readFileSync(path.join(root, 'infra/nginx/nginx.conf'), 'utf8');
  const previousConfig = get('configmap', 'nginx-conf');
  const templates = loadTemplates();
  apply([
    ...infrastructure(), ...templates,
    object('ConfigMap', 'nginx-conf', null, { data: { 'nginx.conf': nginxConfig } }),
  ]);
  if (previousConfig && previousConfig.data?.['nginx.conf'] !== nginxConfig) {
    process.stdout.write(kubectl(['-n', namespace, 'rollout', 'restart', 'deployment/nginx']));
  }
  for (const name of [...databases.map((entry) => `${entry}-db`), 'rabbitmq', 'keycloak', ...workloads]) {
    process.stdout.write(kubectl(['-n', namespace, 'rollout', 'status', `deployment/${name}`, '--timeout=600s']));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

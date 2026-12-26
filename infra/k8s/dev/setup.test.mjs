import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bootstrapSecret,
  checkNamespace,
  customizeTemplate,
  ensurePersistentVolumeClaim,
  ensureSecret,
  getContext,
  getNamespace,
  getNodeEnvironment,
} from './setup.mjs';

test('uses docker-desktop by default and supports a separate local context', () => {
  assert.equal(getContext(''), 'docker-desktop');
  assert.equal(getContext('kind-sis-fresh'), 'kind-sis-fresh');
});

test('supports a valid isolated namespace and production-mode smoke test', () => {
  assert.equal(getNamespace(''), 'sis-dev');
  assert.equal(getNamespace('sis-migration-test'), 'sis-migration-test');
  assert.throws(() => getNamespace('Sis_Invalid'), /valid Kubernetes namespace/);
  assert.equal(getNodeEnvironment(''), 'development');
  assert.equal(getNodeEnvironment('production'), 'production');
  assert.throws(() => getNodeEnvironment('test'), /must be development or production/);
});

function fakeApi(initial = {}) {
  const resources = new Map(Object.entries(initial));
  const created = [];
  return {
    created,
    get: (kind, name) => resources.get(`${kind}/${name}`) ?? null,
    create: (resource) => {
      created.push(resource);
      const stored = resource.kind === 'Secret' ? storedSecret(resource.stringData) : resource;
      resources.set(`${resource.kind.toLowerCase()}/${resource.metadata.name}`, stored);
    },
  };
}

function storedSecret(data) {
  return { data: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, Buffer.from(value).toString('base64')])) };
}

test('preserves existing secrets and rejects inconsistent credentials', () => {
  const api = fakeApi({ 'secret/example': storedSecret({ password: 'existing', extra: 'preserved' }) });
  assert.deepEqual(ensureSecret(api, 'example', { password: 'existing' }), { password: 'existing', extra: 'preserved' });
  assert.throws(() => ensureSecret(api, 'example', { password: 'different' }), /was not changed/);
  assert.equal(api.created.length, 0);
});

test('creates a missing secret without overwriting existing resources', () => {
  const api = fakeApi();
  ensureSecret(api, 'new-secret', { password: 'generated' });
  assert.equal(api.created.length, 1);
  assert.equal(api.created[0].metadata.name, 'new-secret');
  assert.equal(api.created[0].stringData.password, 'generated');
});

test('preserves existing persistent volume claims', () => {
  const api = fakeApi({ 'pvc/identity-db-data': { metadata: { name: 'identity-db-data' } } });
  ensurePersistentVolumeClaim(api, 'identity-db-data');
  ensurePersistentVolumeClaim(api, 'grades-db-data');
  assert.deepEqual(api.created.map((resource) => resource.metadata.name), ['grades-db-data']);
});

test('does not replace a missing bootstrap secret when data already exists', () => {
  const api = fakeApi({ 'pvc/identity-db-data': { metadata: { name: 'identity-db-data' } } });
  assert.throws(() => bootstrapSecret(api), /refusing to generate replacement credentials/);
  assert.equal(api.created.length, 0);
});

test('generates bootstrap credentials once and reuses them on reruns', () => {
  const api = fakeApi();
  const first = bootstrapSecret(api);
  const second = bootstrapSecret(api);
  assert.deepEqual(second, first);
  assert.equal(Buffer.from(first['profile-key'], 'base64').length, 32);
  assert.equal(api.created.length, 1);
});

test('rejects a pre-existing namespace without the development marker', () => {
  assert.throws(() => checkNamespace({ metadata: { labels: {} } }), /refusing to modify/);
  assert.throws(() => checkNamespace({ metadata: { labels: { 'sis-local.dev/setup': 'sis-local-development' } } }), /injection enabled/);
  assert.doesNotThrow(() => checkNamespace({ metadata: { labels: {
    'sis-local.dev/setup': 'sis-local-development', 'istio-injection': 'enabled',
  } } }));
});

test('retargets Istio principals without changing their service accounts', () => {
  const policy = {
    kind: 'AuthorizationPolicy', metadata: { name: 'enrollment', namespace: 'sis' },
    spec: { rules: [{ from: [{ source: { principals: [
      'cluster.local/ns/sis/sa/gateway-sa', 'cluster.local/ns/sis/sa/grades-sa',
    ] } }] }] },
  };
  customizeTemplate(policy);
  assert.equal(policy.metadata.namespace, 'sis-dev');
  assert.deepEqual(policy.spec.rules[0].from[0].source.principals, [
    'cluster.local/ns/sis-dev/sa/gateway-sa', 'cluster.local/ns/sis-dev/sa/grades-sa',
  ]);
});

test('sets schema mode only for application workloads', () => {
  const resource = {
    kind: 'Deployment', metadata: { name: 'grades', namespace: 'sis' },
    spec: { template: { metadata: {}, spec: { containers: [{
      name: 'grades', image: '9574/grades:latest',
      env: [{ name: 'NODE_ENV', value: 'production' }, { name: 'PORT', value: '3003' }],
    }] } } },
  };
  const container = customizeTemplate(resource).spec.template.spec.containers[0];
  assert.deepEqual(container.env, [
    { name: 'PORT', value: '3003' }, { name: 'NODE_ENV', value: 'development' },
  ]);
  assert.deepEqual(container.envFrom, [{ secretRef: { name: 'grades-env' } }]);
  assert.deepEqual(container.readinessProbe.httpGet, { path: '/health', port: 3003 });
  const productionContainer = customizeTemplate(resource, 'production').spec.template.spec.containers[0];
  assert.equal(productionContainer.env.at(-1).value, 'production');
});

import { readFile, writeFile } from 'node:fs/promises';
import ts from 'typescript';

const workerName = 'frequi-terminal';
const hostname = 'strc.kexu.win';
const namespaceIdPattern = /^[a-f0-9]{32}$/i;
const [configFile] = process.argv.slice(2);
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
const adminPath = process.env.ADMIN_PATH?.trim();

if (!configFile || !namespaceIdPattern.test(accountId ?? '') || !apiToken || !adminPath) {
  throw new Error('Deployment requires an output path, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN and ADMIN_PATH.');
}

const accountUrl = 'https://api.cloudflare.com/client/v4/accounts/' + accountId;
const scriptPath = '/workers/scripts/' + workerName;

async function getCloudflare(path, description) {
  const response = await fetch(accountUrl + path, {
    headers: { Authorization: 'Bearer ' + apiToken },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) {
    throw new Error('Could not read ' + description + ' from Cloudflare (HTTP ' + response.status + ').');
  }
  return body.result;
}

const [domains, settings, deploymentHistory] = await Promise.all([
  getCloudflare('/workers/domains?hostname=' + hostname, 'the custom domain'),
  getCloudflare(scriptPath + '/settings', 'Worker settings'),
  getCloudflare(scriptPath + '/deployments', 'Worker deployment history'),
]);

if (!domains.some((domain) => domain.hostname === hostname && domain.service === workerName)) {
  throw new Error('The custom domain is not bound to the expected production Worker.');
}

if (!settings.bindings.some((binding) =>
  binding.name === 'ADMIN_PATH' && binding.type === 'plain_text' && binding.text === adminPath
)) {
  throw new Error('ADMIN_PATH does not match the production Worker setting.');
}
if (!settings.bindings.some((binding) => binding.name === 'ADMIN_TOKEN' && binding.type === 'secret_text')) {
  throw new Error('The production Worker is missing its ADMIN_TOKEN secret.');
}

const deployments = deploymentHistory.deployments ?? deploymentHistory;
const latestDeployment = deployments.reduce((latest, deployment) =>
  !latest || deployment.created_on > latest.created_on ? deployment : latest, null);
const versions = latestDeployment?.versions;
if (versions?.length !== 1 || versions[0].percentage !== 100) {
  throw new Error('Expected one Worker version serving all production traffic.');
}

const version = await getCloudflare(
  scriptPath + '/versions/' + encodeURIComponent(versions[0].version_id),
  'the active Worker version',
);
const kv = version.resources.bindings.find((binding) =>
  binding.name === 'BOTS_KV' && binding.type === 'kv_namespace'
);
const kvId = kv?.namespace_id ?? kv?.id;
if (!namespaceIdPattern.test(kvId ?? '')) {
  throw new Error('The active Worker version is missing a valid BOTS_KV binding.');
}
if (process.env.GITHUB_ACTIONS === 'true') {
  console.log('::add-mask::' + kvId);
}

const template = await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
const { config, error } = ts.parseConfigFileTextToJson('wrangler.jsonc', template);
if (error || config.name !== workerName) {
  throw new Error('Invalid Wrangler template for the production Worker.');
}

const templateAdminPath = config.vars.ADMIN_PATH;
config.vars.ADMIN_PATH = adminPath;
config.assets.run_worker_first = config.assets.run_worker_first.map((path) => {
  if (path === templateAdminPath) return adminPath;
  if (path === templateAdminPath + '/*') return adminPath + '/*';
  return path;
});
config.kv_namespaces.find((binding) => binding.binding === 'BOTS_KV').id = kvId;

await writeFile(configFile, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 });

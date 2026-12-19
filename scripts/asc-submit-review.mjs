#!/usr/bin/env node
/**
 * Envía a revisión de Apple la versión de iOS recién subida por EAS.
 *
 * EAS (`eas build --auto-submit`) solo sube la compilación a App Store
 * Connect / TestFlight. Esto hace lo que antes se hacía a mano:
 *   1. Espera a que Apple procese la compilación de esa versión.
 *   2. Crea (o reutiliza) la versión de la App Store y le asigna la compilación.
 *   3. Pone las novedades (las líneas de socio de la primera entrada de
 *      src/content/releaseNotes.ts).
 *   4. La envía a revisión, con publicación automática al aprobarse.
 *
 * Uso:  node scripts/asc-submit-review.mjs [--version 1.26.0] [--dry-run]
 * Variables (secretos de GitHub, nunca en el repo):
 *   ASC_KEY_ID, ASC_ISSUER_ID, ASC_PRIVATE_KEY (contenido del .p8)
 *   En local, en vez de ASC_PRIVATE_KEY: ASC_PRIVATE_KEY_PATH (ruta al .p8)
 * --dry-run: solo lee y cuenta lo que haría; no cambia nada en Apple.
 */
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const VERSION = args.includes('--version')
  ? args[args.indexOf('--version') + 1]
  : JSON.parse(readFileSync(path.join(root, 'app.json'), 'utf8')).expo.version;
const APP_ID = JSON.parse(readFileSync(path.join(root, 'eas.json'), 'utf8')).submit.production.ios.ascAppId;

const WAIT_MINUTES = Number(process.env.ASC_WAIT_MINUTES || 90);
const API = 'https://api.appstoreconnect.apple.com';

const log = (...m) => console.log(...m);
function fail(msg) { console.error(`✗ ${msg}`); process.exit(1); }

// ── Novedades: líneas de socio de la primera entrada de releaseNotes.ts ──
export function storeNotesFromReleaseNotes(source) {
  const start = source.indexOf('RELEASE_NOTES');
  const member = source.slice(start).match(/member:\s*\[([\s\S]*?)\]/);
  if (!member) return null;
  const lines = [...member[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'"));
  return lines.length ? lines.map((l) => `- ${l}.`).join('\n') : null;
}

// ── Token de la API (JWT ES256, 20 min) ──
function token() {
  const { ASC_KEY_ID: kid, ASC_ISSUER_ID: iss, ASC_PRIVATE_KEY_PATH: keyPath } = process.env;
  // En CI, el contenido del .p8 (secreto); en local, la ruta al fichero
  const pem = process.env.ASC_PRIVATE_KEY || (keyPath ? readFileSync(keyPath, 'utf8') : '');
  if (!kid || !iss || !pem) fail('Faltan ASC_KEY_ID, ASC_ISSUER_ID y ASC_PRIVATE_KEY (o ASC_PRIVATE_KEY_PATH).');
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const data = `${b64({ alg: 'ES256', kid, typ: 'JWT' })}.${b64({ iss, iat: now, exp: now + 19 * 60, aud: 'appstoreconnect-v1' })}`;
  const key = createPrivateKey(pem.replace(/\\n/g, '\n'));
  const sig = sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `${data}.${sig}`;
}

async function api(method, url, body) {
  if (DRY_RUN && method !== 'GET') { log(`  [simulación] ${method} ${url}`); return { data: { id: 'dry-run' } }; }
  const res = await fetch(`${API}${url}`, {
    method,
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) fail(`${method} ${url} → ${res.status}\n${text}`);
  return text ? JSON.parse(text) : {};
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForBuild() {
  const deadline = Date.now() + WAIT_MINUTES * 60_000;
  for (;;) {
    const { data } = await api('GET',
      `/v1/builds?filter[app]=${APP_ID}&filter[preReleaseVersion.version]=${VERSION}&sort=-uploadedDate&limit=1&fields[builds]=version,processingState,uploadedDate`);
    const build = data?.[0];
    if (build?.attributes.processingState === 'VALID') return build;
    if (build && ['FAILED', 'INVALID'].includes(build.attributes.processingState)) {
      fail(`Apple rechazó la compilación ${build.attributes.version}: ${build.attributes.processingState}`);
    }
    if (DRY_RUN) {
      log(build ? `  Compilación ${build.attributes.version}: ${build.attributes.processingState}` : '  Aún no hay compilación de esta versión.');
      return build ?? null;
    }
    if (Date.now() > deadline) fail(`Tras ${WAIT_MINUTES} min no hay compilación procesada de ${VERSION}.`);
    log(`  ${build ? `Compilación ${build.attributes.version}: ${build.attributes.processingState}` : 'Aún no ha llegado'}… espero 1 min`);
    await sleep(60_000);
  }
}

async function main() {
  log(`Versión ${VERSION} · app ${APP_ID}${DRY_RUN ? ' · SIMULACIÓN' : ''}`);

  const notes = storeNotesFromReleaseNotes(readFileSync(path.join(root, 'src/content/releaseNotes.ts'), 'utf8'));
  if (!notes) fail('No encuentro las novedades de socio en src/content/releaseNotes.ts.');
  log(`Novedades:\n${notes}`);

  log('1. Compilación procesada por Apple');
  const build = await waitForBuild();
  if (build) log(`  ✓ Compilación ${build.attributes.version}`);

  log('2. Versión de la App Store');
  const versions = await api('GET',
    `/v1/apps/${APP_ID}/appStoreVersions?filter[platform]=IOS&fields[appStoreVersions]=versionString,appStoreState&limit=10`);
  const editable = ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY'];
  const same = versions.data.find((v) => v.attributes.versionString === VERSION);
  if (same && !editable.includes(same.attributes.appStoreState)) {
    log(`  La versión ${VERSION} ya está en estado ${same.attributes.appStoreState}: nada que hacer.`);
    return;
  }
  let version = same ?? versions.data.find((v) => editable.includes(v.attributes.appStoreState));
  if (version && version.attributes.versionString !== VERSION) {
    log(`  Reutilizo la versión en preparación ${version.attributes.versionString} → ${VERSION}`);
    await api('PATCH', `/v1/appStoreVersions/${version.id}`, {
      data: { type: 'appStoreVersions', id: version.id, attributes: { versionString: VERSION } },
    });
  } else if (!version) {
    log('  Creo la versión');
    ({ data: version } = await api('POST', '/v1/appStoreVersions', {
      data: {
        type: 'appStoreVersions',
        attributes: { platform: 'IOS', versionString: VERSION, releaseType: 'AFTER_APPROVAL' },
        relationships: { app: { data: { type: 'apps', id: APP_ID } } },
      },
    }));
  } else {
    log(`  ✓ Ya existe (${version.attributes.appStoreState})`);
  }

  if (DRY_RUN && !build) { log('Simulación: sin compilación procesada, paro aquí.'); return; }

  log('3. Compilación, publicación automática y novedades');
  await api('PATCH', `/v1/appStoreVersions/${version.id}`, {
    data: { type: 'appStoreVersions', id: version.id, attributes: { releaseType: 'AFTER_APPROVAL' } },
  });
  await api('PATCH', `/v1/appStoreVersions/${version.id}/relationships/build`, { data: { type: 'builds', id: build.id } });
  if (version.id !== 'dry-run') {
    const locs = await api('GET', `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations?fields[appStoreVersionLocalizations]=locale`);
    for (const loc of locs.data) {
      log(`  Novedades en ${loc.attributes.locale}`);
      await api('PATCH', `/v1/appStoreVersionLocalizations/${loc.id}`, {
        data: { type: 'appStoreVersionLocalizations', id: loc.id, attributes: { whatsNew: notes } },
      });
    }
  }

  log('4. Envío a revisión');
  const open = await api('GET', `/v1/reviewSubmissions?filter[app]=${APP_ID}&filter[platform]=IOS&filter[state]=READY_FOR_REVIEW&limit=1`);
  let submission = open.data?.[0];
  if (!submission) {
    ({ data: submission } = await api('POST', '/v1/reviewSubmissions', {
      data: { type: 'reviewSubmissions', attributes: { platform: 'IOS' }, relationships: { app: { data: { type: 'apps', id: APP_ID } } } },
    }));
  }
  await api('POST', '/v1/reviewSubmissionItems', {
    data: {
      type: 'reviewSubmissionItems',
      relationships: {
        reviewSubmission: { data: { type: 'reviewSubmissions', id: submission.id } },
        appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } },
      },
    },
  });
  await api('PATCH', `/v1/reviewSubmissions/${submission.id}`, {
    data: { type: 'reviewSubmissions', id: submission.id, attributes: { submitted: true } },
  });
  log(DRY_RUN ? '✓ Simulación completa: no se ha cambiado nada.' : `✓ ${VERSION} enviada a revisión. Se publicará sola al aprobarse.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => fail(e.stack || String(e)));
}

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { ensureNoLinks } from './files.mjs';

export async function rehearsalCertificate(configPath = process.env.KDL_M023_CERT_CONFIG) {
  if (!configPath) throw Error('M023_REHEARSAL_CERTIFICATE_REQUIRED');
  const directory = dirname(resolve(configPath));
  for (const name of ['server-config.json', 'server.key', 'server.crt', 'root.crt'])
    await ensureNoLinks(directory, resolve(directory, name));
  const info = JSON.parse(await readFile(configPath, 'utf8'));
  if (info.address !== '127.0.0.1' || info.rootSigningKeyRetained !== false) throw Error('M023_CERTIFICATE_INVALID');
  const key = await readFile(resolve(directory, 'server.key'));
  const pem = await readFile(resolve(directory, 'server.crt')), ca = await readFile(resolve(directory, 'root.crt'));
  const leaf = new X509Certificate(pem), root = new X509Certificate(ca), now = Date.now();
  if (!root.ca || leaf.ca || !root.verify(root.publicKey) || !leaf.verify(root.publicKey) || !leaf.checkIssued(root)
    || !leaf.checkPrivateKey(createPrivateKey(key)) || !leaf.checkIP('127.0.0.1') || !leaf.checkHost('localhost')
    || [leaf, root].some(c => now < Date.parse(c.validFrom) || now >= Date.parse(c.validTo))) throw Error('M023_CERTIFICATE_INVALID');
  return { key, cert: Buffer.concat([pem, Buffer.from('\n'), ca]), ca, leaf, certificateFingerprint: root.fingerprint256 };
}

/**
 * End-to-end Humonics Protocol demo script (Stellar Testnet)
 *
 * Usage:
 *   CREATOR_SECRET=S... BUYER_SECRET=S... SAC_TOKEN=C... CERT_ID=<64-hex> npx ts-node examples/e2e-license-flow.ts
 *   # Or read-only check against any content hash:
 *   CONTENT_HASH=<64-hex> npx ts-node examples/e2e-license-flow.ts
 */
import { Keypair } from '@stellar/stellar-sdk';
import {
  HumonicsClient,
  createC2PAManifest,
  hashC2PAManifest,
  verifyC2PAManifestBinding,
} from '../src/index.js';

async function main() {
  const client = new HumonicsClient({ network: 'testnet' });

  const contentHash = process.env['CONTENT_HASH'] ?? 'a'.repeat(64);
  console.log(`1. Verifying content hash on Stellar Testnet: ${contentHash}`);
  const status = await client.verify(contentHash);
  console.log('   Verification result:', status);

  // Build & verify a local C2PA manifest binding
  const creatorDid = process.env['CREATOR_SECRET']
    ? `did:stellar:${Keypair.fromSecret(process.env['CREATOR_SECRET']).publicKey()}`
    : 'did:stellar:GCFGKLCBV5IGJYGRR7FJNU53HFV5674PMQNNJT6HRAFGUAHZ7V3ZELXR';

  const manifest = createC2PAManifest({
    contentHash,
    creatorDid,
    title: 'Humonics E2E Demo Content',
    format: 'text/plain',
  });
  const c2paHash = hashC2PAManifest(manifest);
  console.log(`2. C2PA manifest hash: ${c2paHash} (bound=${verifyC2PAManifestBinding(manifest, contentHash, creatorDid)})`);

  // Optional live licensing flow when secrets & certId are provided
  const certId = process.env['CERT_ID'];
  const token = process.env['SAC_TOKEN'];
  const creatorSecret = process.env['CREATOR_SECRET'];
  const buyerSecret = process.env['BUYER_SECRET'];
  const price = process.env['LICENSE_PRICE'] ?? '1000000'; // 0.1 USDC/XLM (7 decimals)

  if (certId && token && creatorSecret) {
    const creator = Keypair.fromSecret(creatorSecret);
    console.log(`3. Setting license price (${price}) on cert ${certId}...`);
    const setTx = await client.setLicensePrice({ certId, token, price, keypair: creator });
    console.log(`   setLicensePrice tx: ${setTx}`);

    const terms = await client.getLicensePrice(certId);
    console.log('   Active license terms:', terms);

    if (buyerSecret) {
      const buyer = Keypair.fromSecret(buyerSecret);
      console.log(`4. Purchasing license as ${buyer.publicKey()}...`);
      const buyTx = await client.purchaseLicense(certId, buyer);
      console.log(`   purchaseLicense tx: ${buyTx}`);
      const licensed = await client.hasLicense(certId, buyer.publicKey());
      const ts = await client.getLicenseTimestamp(certId, buyer.publicKey());
      console.log(`   hasLicense=${licensed}, purchasedAt=${ts}`);
    }
  } else {
    console.log('3. Skipping live licensing tx (set CERT_ID, SAC_TOKEN, CREATOR_SECRET, optional BUYER_SECRET).');
  }
}

main().catch((err) => {
  console.error('Demo failed:', err);
  process.exit(1);
});

import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { publicKeyFromBase64, verifyPublisherSignature } from './publisher-verify';

function makeKeypair(): { publicB64: string; sign: (buf: Buffer) => string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  // Raw 32-byte key = last 32 bytes of the SPKI DER export.
  const der = publicKey.export({ format: 'der', type: 'spki' });
  const publicB64 = Buffer.from(der.subarray(der.length - 32)).toString('base64');
  return {
    publicB64,
    sign: (buf) => crypto.sign(null, buf, privateKey).toString('base64'),
  };
}

const tarball = Buffer.from('fake tarball bytes for signing');

describe('publisher signature verification', () => {
  it('verifies a correctly signed tarball', () => {
    const kp = makeKeypair();
    const status = verifyPublisherSignature(
      tarball,
      { id: 'p', publisher: 'acme', signature: kp.sign(tarball) },
      { acme: kp.publicB64 }
    );
    expect(status).toBe('verified');
  });

  it('rejects a tampered tarball', () => {
    const kp = makeKeypair();
    const sig = kp.sign(tarball);
    expect(() =>
      verifyPublisherSignature(
        Buffer.concat([tarball, Buffer.from('!')]),
        { id: 'p', publisher: 'acme', signature: sig },
        { acme: kp.publicB64 }
      )
    ).toThrow(/FAILED/);
  });

  it('rejects a signature from the wrong key', () => {
    const kp = makeKeypair();
    const other = makeKeypair();
    expect(() =>
      verifyPublisherSignature(
        tarball,
        { id: 'p', publisher: 'acme', signature: other.sign(tarball) },
        { acme: kp.publicB64 }
      )
    ).toThrow(/FAILED/);
  });

  it('fails closed when the claimed publisher key is not trusted', () => {
    const kp = makeKeypair();
    expect(() =>
      verifyPublisherSignature(
        tarball,
        { id: 'p', publisher: 'unknown', signature: kp.sign(tarball) },
        {}
      )
    ).toThrow(/not in the local trust store/);
  });

  it('rejects a partial signature (publisher without signature)', () => {
    expect(() =>
      verifyPublisherSignature(tarball, { id: 'p', publisher: 'acme' }, {})
    ).toThrow(/partial signature/);
  });

  it('lets an unsigned listing through as before', () => {
    expect(verifyPublisherSignature(tarball, { id: 'p' }, {})).toBe('unsigned');
  });

  it('rejects a public key of the wrong length', () => {
    expect(() => publicKeyFromBase64(Buffer.from('short').toString('base64'))).toThrow(/32 bytes/);
  });
});

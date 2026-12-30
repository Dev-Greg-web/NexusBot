import { describe, expect, it } from 'vitest';
import { isAuthorizedCompanionRequest } from '../../shared/security/companionAuth.ts';
import type { IncomingMessage } from 'node:http';

function mockReq(headers: Record<string, string>, remoteAddress = '127.0.0.1'): IncomingMessage {
  return { headers, socket: { remoteAddress } } as unknown as IncomingMessage;
}

describe('companion auth CSWSH protection', () => {
  it('rejects Origin: http://localhost:3000 without x-nexus-token', () => {
    const req = mockReq({ origin: 'http://localhost:3000' });
    expect(isAuthorizedCompanionRequest(req)).toBe(false);
  });

  it('rejects Origin: http://127.0.0.1:9999 without x-nexus-token', () => {
    const req = mockReq({ origin: 'http://127.0.0.1:9999' });
    expect(isAuthorizedCompanionRequest(req)).toBe(false);
  });

  it('rejects invalid x-nexus-token even on loopback', () => {
    const req = mockReq({ 'x-nexus-token': 'deadbeef' });
    expect(isAuthorizedCompanionRequest(req)).toBe(false);
  });
});

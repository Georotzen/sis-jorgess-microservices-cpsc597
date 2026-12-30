import { isIP } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';

export function configureTrustedProxies(
  app: Pick<NestExpressApplication, 'set'>,
  value = process.env.GATEWAY_TRUSTED_PROXY_IPS,
): void {
  if (!value) {
    app.set('trust proxy', false);
    return;
  }

  const addresses = value.split(',').map((address) => address.trim());
  if (addresses.some((address) => isIP(address) === 0)) {
    throw new Error('GATEWAY_TRUSTED_PROXY_IPS must contain only comma-separated IP addresses');
  }
  app.set('trust proxy', addresses);
}

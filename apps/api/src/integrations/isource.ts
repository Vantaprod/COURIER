import { createHmac, timingSafeEqual } from 'node:crypto';

export interface ExternalShipmentRequest {
  externalOrderReference: string;
  pickupAddress: string;
  destinationAddress: string;
  customerReference: string;
}

export interface ExternalDeliveryStatus {
  externalOrderReference: string;
  eventId: string;
  status: string;
  occurredAt: string;
}

export interface LogisticsIntegration {
  readonly source: string;
  mapShipment(input: ExternalShipmentRequest): {
    externalOrderReference: string;
    integrationSource: string;
    pickupAddress: string;
    destinationAddress: string;
  };
}

export const isourceAdapter: LogisticsIntegration = {
  source: 'isource',
  mapShipment(input) {
    return {
      externalOrderReference: input.externalOrderReference,
      integrationSource: this.source,
      pickupAddress: input.pickupAddress,
      destinationAddress: input.destinationAddress,
    };
  },
};

export function verifyIsourceSignature(
  rawBody: string,
  signature: string,
  secret: string,
): boolean {
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const supplied = Buffer.from(signature, 'hex');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

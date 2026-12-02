export const deliveryStates = [
  'CREATED',
  'PAYMENT_PENDING',
  'CONFIRMED',
  'SEARCHING_FOR_RIDER',
  'RIDER_ASSIGNED',
  'RIDER_EN_ROUTE_TO_PICKUP',
  'RIDER_ARRIVED_AT_PICKUP',
  'PARCEL_PICKED_UP',
  'IN_TRANSIT',
  'RIDER_ARRIVED_AT_DESTINATION',
  'DELIVERED',
  'CANCELLED',
  'FAILED',
  'RETURN_REQUESTED',
  'RETURN_IN_TRANSIT',
  'RETURNED',
  'DELIVERY_DISPUTED',
] as const;

export type DeliveryState = (typeof deliveryStates)[number];

const transitions: Record<DeliveryState, readonly DeliveryState[]> = {
  CREATED: ['PAYMENT_PENDING', 'CONFIRMED', 'CANCELLED'],
  PAYMENT_PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['SEARCHING_FOR_RIDER', 'CANCELLED'],
  SEARCHING_FOR_RIDER: ['RIDER_ASSIGNED', 'CANCELLED', 'FAILED'],
  RIDER_ASSIGNED: ['RIDER_EN_ROUTE_TO_PICKUP', 'SEARCHING_FOR_RIDER', 'CANCELLED'],
  RIDER_EN_ROUTE_TO_PICKUP: ['RIDER_ARRIVED_AT_PICKUP', 'CANCELLED', 'FAILED'],
  RIDER_ARRIVED_AT_PICKUP: ['PARCEL_PICKED_UP', 'FAILED'],
  PARCEL_PICKED_UP: ['IN_TRANSIT', 'FAILED'],
  IN_TRANSIT: [
    'RIDER_ARRIVED_AT_DESTINATION',
    'FAILED',
    'RETURN_REQUESTED',
    'DELIVERY_DISPUTED',
  ],
  RIDER_ARRIVED_AT_DESTINATION: ['DELIVERED', 'FAILED', 'DELIVERY_DISPUTED'],
  DELIVERED: [],
  CANCELLED: [],
  FAILED: ['RETURN_REQUESTED'],
  RETURN_REQUESTED: ['RETURN_IN_TRANSIT', 'DELIVERY_DISPUTED'],
  RETURN_IN_TRANSIT: ['RETURNED', 'DELIVERY_DISPUTED'],
  RETURNED: [],
  DELIVERY_DISPUTED: ['DELIVERED', 'FAILED', 'RETURN_REQUESTED'],
};

export function canTransition(from: DeliveryState, to: DeliveryState): boolean {
  return transitions[from].includes(to);
}

export function assertTransition(from: DeliveryState, to: DeliveryState): void {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid delivery transition: ${from} -> ${to}`);
  }
}

export function isLocationSharingState(state: DeliveryState): boolean {
  return [
    'RIDER_EN_ROUTE_TO_PICKUP',
    'RIDER_ARRIVED_AT_PICKUP',
    'PARCEL_PICKED_UP',
    'IN_TRANSIT',
    'RIDER_ARRIVED_AT_DESTINATION',
  ].includes(state);
}

export function isTerminalState(state: DeliveryState): boolean {
  return ['DELIVERED', 'CANCELLED', 'RETURNED'].includes(state);
}

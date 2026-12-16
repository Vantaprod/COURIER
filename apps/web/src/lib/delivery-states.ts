export type DeliveryState =
  | 'CREATED'
  | 'PAYMENT_PENDING'
  | 'CONFIRMED'
  | 'SEARCHING_FOR_RIDER'
  | 'RIDER_ASSIGNED'
  | 'RIDER_EN_ROUTE_TO_PICKUP'
  | 'RIDER_ARRIVED_AT_PICKUP'
  | 'PARCEL_PICKED_UP'
  | 'IN_TRANSIT'
  | 'RIDER_ARRIVED_AT_DESTINATION'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'FAILED'
  | 'RETURN_REQUESTED'
  | 'RETURN_IN_TRANSIT'
  | 'RETURNED'
  | 'DELIVERY_DISPUTED';

export const stateLabels: Record<DeliveryState, string> = {
  CREATED: 'Delivery created',
  PAYMENT_PENDING: 'Payment pending',
  CONFIRMED: 'Delivery confirmed',
  SEARCHING_FOR_RIDER: 'Finding a rider',
  RIDER_ASSIGNED: 'Rider assigned',
  RIDER_EN_ROUTE_TO_PICKUP: 'Rider on the way to pickup',
  RIDER_ARRIVED_AT_PICKUP: 'Rider arrived at pickup',
  PARCEL_PICKED_UP: 'Parcel picked up',
  IN_TRANSIT: 'On the way to destination',
  RIDER_ARRIVED_AT_DESTINATION: 'Rider arrived at destination',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  FAILED: 'Delivery issue reported',
  RETURN_REQUESTED: 'Return requested',
  RETURN_IN_TRANSIT: 'Return in transit',
  RETURNED: 'Returned',
  DELIVERY_DISPUTED: 'Delivery under review',
};

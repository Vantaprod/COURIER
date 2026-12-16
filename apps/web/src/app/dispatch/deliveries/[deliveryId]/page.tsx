export const instant = false;

import DeliveryHistoryClient from './DeliveryHistoryClient';

export default async function DispatchDeliveryHistoryPage({
  params,
}: {
  params: Promise<{ deliveryId: string }>;
}) {
  const { deliveryId } = await params;
  return <DeliveryHistoryClient deliveryId={deliveryId} />;
}

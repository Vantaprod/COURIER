export const instant = false;

import TrackClient from "./TrackClient";

export default async function TrackPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const raw = params.trackingCode ?? params.number;
  const initialCode = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
  return <TrackClient initialCode={initialCode} />;
}
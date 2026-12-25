'use client';

import { useEffect, useRef, useState } from 'react';

export interface MapPoint {
  id: string;
  title: string;
  latitude: number;
  longitude: number;
  label: string;
  color?: string;
}

interface CourierMapProps {
  points: MapPoint[];
  encodedPolyline?: string | null;
  path?: Array<{ latitude: number; longitude: number }>;
  height?: number;
}

declare global {
  interface Window {
    courierMapsPromise?: Promise<void>;
  }
}

function loadGoogleMaps(apiKey: string): Promise<void> {
  if (window.google?.maps?.Map) return Promise.resolve();
  if (window.courierMapsPromise) return window.courierMapsPromise;

  window.courierMapsPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=geometry`;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      window.courierMapsPromise = undefined;
      reject(new Error('Google Maps could not be loaded. Check the restricted browser key.'));
    };
    document.head.appendChild(script);
  });
  return window.courierMapsPromise;
}

export default function CourierMap({
  points,
  encodedPolyline,
  path,
  height = 380,
}: CourierMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markerRefs = useRef(new Map<string, google.maps.Marker>());
  const polylineRef = useRef<google.maps.Polyline | null>(null);
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_KEY;
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState(
    apiKey
      ? ''
      : 'Map view is unavailable until a restricted Google Maps browser key is configured.',
  );

  useEffect(() => {
    let active = true;
    if (!apiKey) {
      return () => {
        active = false;
      };
    }

    loadGoogleMaps(apiKey)
      .then(() => {
        if (!active || !containerRef.current) return;
        mapRef.current = new google.maps.Map(containerRef.current, {
          center: { lat: 0, lng: 0 },
          zoom: 2,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: true,
          gestureHandling: 'cooperative',
          backgroundColor: '#071831',
          styles: [
            { elementType: 'geometry', stylers: [{ color: '#102b50' }] },
            { elementType: 'labels.text.fill', stylers: [{ color: '#e2e8f0' }] },
            { elementType: 'labels.text.stroke', stylers: [{ color: '#071831' }] },
            { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#1b3a63' }] },
            { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0a1e3d' }] },
          ],
        });
        setMapReady(true);
      })
      .catch((error: unknown) => {
        if (active) {
          setMapError(error instanceof Error ? error.message : 'Map view could not be loaded.');
        }
      });

    return () => {
      active = false;
    };
  }, [apiKey]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || !window.google?.maps) return;

    const visibleIds = new Set(points.map((point) => point.id));
    for (const [id, marker] of markerRefs.current) {
      if (!visibleIds.has(id)) {
        marker.setMap(null);
        markerRefs.current.delete(id);
      }
    }

    const bounds = new google.maps.LatLngBounds();
    for (const point of points) {
      const position = { lat: point.latitude, lng: point.longitude };
      bounds.extend(position);
      const options: google.maps.MarkerOptions = {
        map,
        position,
        title: point.title,
        label: {
          text: point.label,
          color: '#071831',
          fontWeight: '700',
          fontSize: '11px',
        },
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 12,
          fillColor: point.color || '#ff6b16',
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 2,
        },
      };
      const existing = markerRefs.current.get(point.id);
      if (existing) {
        existing.setPosition(position);
        existing.setTitle(point.title);
      } else {
        markerRefs.current.set(point.id, new google.maps.Marker(options));
      }
    }

    polylineRef.current?.setMap(null);
    polylineRef.current = null;
    if (encodedPolyline && google.maps.geometry?.encoding) {
      const routePath = google.maps.geometry.encoding.decodePath(encodedPolyline);
      polylineRef.current = new google.maps.Polyline({
        path: routePath,
        geodesic: true,
        strokeColor: '#ff6b16',
        strokeOpacity: 0.9,
        strokeWeight: 4,
        map,
      });
      routePath.forEach((point) => bounds.extend(point));
    } else if (path && path.length > 1) {
      const historicalPath = path.map((point) => ({
        lat: point.latitude,
        lng: point.longitude,
      }));
      polylineRef.current = new google.maps.Polyline({
        path: historicalPath,
        geodesic: true,
        strokeColor: '#ff6b16',
        strokeOpacity: 0.9,
        strokeWeight: 4,
        map,
      });
      historicalPath.forEach((point) => bounds.extend(point));
    }

    if (points.length > 1 || (path?.length ?? 0) > 1) {
      map.fitBounds(bounds, 54);
    } else if (points.length === 1) {
      map.setCenter({ lat: points[0].latitude, lng: points[0].longitude });
      map.setZoom(15);
    }
  }, [encodedPolyline, mapReady, path, points]);

  return (
    <div className="courier-map-frame" style={{ height }}>
      <div ref={containerRef} className="courier-map" aria-label="Interactive delivery map" />
      {mapError && <p className="map-message" role="status">{mapError}</p>}
      {!mapError && !mapReady && <p className="map-message" role="status">Loading map provider…</p>}
      {mapReady && points.length === 0 && (
        <p className="map-message map-message-bottom" role="status">
          No live location is available yet. No sample coordinates are shown.
        </p>
      )}
    </div>
  );
}

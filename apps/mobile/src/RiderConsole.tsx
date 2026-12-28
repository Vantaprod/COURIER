import * as Crypto from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import * as Network from 'expo-network';
import { StatusBar } from 'expo-status-bar';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from 'react-native-maps';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  courierApi,
  CourierApiError,
  login,
  logout,
} from './api';
import {
  flushQueuedLocations,
  locationOptions,
  recordLocation,
  requestLocationPermissions,
  startLocationUpdates,
  stopLocationUpdates,
  type LocationScope,
  type LocationSession,
} from './location-task';
import { bytesToBase64, decodePolyline, formatQuotedTotal, readableDistance, readableDuration } from './lib/helpers';
import { palette } from './theme';

type DeliveryState =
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

interface RiderUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
}

interface RouteEstimate {
  distanceMeters: number;
  durationSeconds: number;
  encodedPolyline: string;
}

interface ActiveDelivery {
  deliveryId: string;
  trackingCode: string;
  state: DeliveryState;
  description: string | null;
  weightKg: number | null;
  size: string | null;
  quotedCurrency: string | null;
  quotedTotalMinor: number | null;
  pickupAddress: string;
  destinationAddress: string;
  pickupLatitude: number;
  pickupLongitude: number;
  destinationLatitude: number;
  destinationLongitude: number;
  deliveryInstructions: string | null;
  pickupContactName: string | null;
  pickupContactPhone: string | null;
  destinationContactName: string | null;
  destinationContactPhone: string | null;
  trackingEnabled: boolean;
  latitude: number | null;
  longitude: number | null;
  recordedAt: string | null;
  route: RouteEstimate | null;
  routeTarget: 'PICKUP' | 'DESTINATION';
  proofUploaded: boolean;
  routeUnavailableReason?: string;
}

interface Job {
  deliveryId: string;
  trackingCode: string;
  createdAt: string;
}

interface RiderProfile {
  publicName: string;
  available: boolean;
}

interface RiderHandover {
  handoverId: string;
  deliveryId: string;
  trackingCode: string;
  fromRiderName: string;
  notes: string | null;
}

interface Colleague {
  riderId: string;
  publicName: string;
}

interface RiderConsoleProps {
  onClose: () => void;
}

const nextStates: Partial<Record<DeliveryState, DeliveryState>> = {
  RIDER_EN_ROUTE_TO_PICKUP: 'RIDER_ARRIVED_AT_PICKUP',
  RIDER_ARRIVED_AT_PICKUP: 'PARCEL_PICKED_UP',
  PARCEL_PICKED_UP: 'IN_TRANSIT',
  IN_TRANSIT: 'RIDER_ARRIVED_AT_DESTINATION',
};

const stateTitles: Record<DeliveryState, string> = {
  CREATED: 'Created',
  PAYMENT_PENDING: 'Payment pending',
  CONFIRMED: 'Confirmed',
  SEARCHING_FOR_RIDER: 'Searching for rider',
  RIDER_ASSIGNED: 'Rider assigned',
  RIDER_EN_ROUTE_TO_PICKUP: 'On the way to pickup',
  RIDER_ARRIVED_AT_PICKUP: 'At pickup',
  PARCEL_PICKED_UP: 'Parcel picked up',
  IN_TRANSIT: 'On the way to destination',
  RIDER_ARRIVED_AT_DESTINATION: 'At destination',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  FAILED: 'Delivery issue',
  RETURN_REQUESTED: 'Return requested',
  RETURN_IN_TRANSIT: 'Return in transit',
  RETURNED: 'Returned',
  DELIVERY_DISPUTED: 'Under review',
};

export default function RiderConsole({ onClose }: RiderConsoleProps) {
  const [entranceOpacity] = useState(() => new Animated.Value(0));
  const [entranceTranslate] = useState(() => new Animated.Value(8));
  const [user, setUser] = useState<RiderUser | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [profile, setProfile] = useState<RiderProfile | null>(null);
  const [activeDelivery, setActiveDelivery] = useState<ActiveDelivery | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [handovers, setHandovers] = useState<RiderHandover[]>([]);
  const [colleagues, setColleagues] = useState<Colleague[]>([]);
  const [handoverTarget, setHandoverTarget] = useState('');
  const [sharingSession, setSharingSession] = useState<LocationSession | null>(null);
  const [backgroundEnabled, setBackgroundEnabled] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const session = await courierApi<{ user: RiderUser }>('auth/me');
    if (session.user.role !== 'RIDER') {
      await logout();
      throw new Error('Only provisioned rider accounts can use the rider application.');
    }
    setUser(session.user);
    const [nextProfile, active, availableJobs, pendingHandovers, riderColleagues] =
      await Promise.all([
        courierApi<RiderProfile>('rider/profile'),
        courierApi<{ delivery: ActiveDelivery | null }>('rider/active-delivery'),
        courierApi<{ jobs: Job[] }>('rider/jobs'),
        courierApi<{ handovers: RiderHandover[] }>('rider/handovers'),
        courierApi<{ riders: Colleague[] }>('rider/colleagues'),
      ]);
    setProfile(nextProfile);
    setActiveDelivery(active.delivery);
    setJobs(availableJobs.jobs);
    setHandovers(pendingHandovers.handovers);
    setColleagues(riderColleagues.riders);
  }, []);

  useEffect(() => {
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async data fetch; setMessage runs only after refresh() rejects
    void refresh().catch((error: unknown) => {
      if (active && !(error instanceof CourierApiError && error.status === 401)) {
        setMessage(error instanceof Error ? error.message : 'Rider profile could not be loaded.');
      }
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void flushQueuedLocations().catch((error: unknown) => {
          setMessage(error instanceof Error ? error.message : 'Queued GPS could not be uploaded.');
        });
        void refresh().catch((error: unknown) => {
          setMessage(error instanceof Error ? error.message : 'Rider data could not be refreshed.');
        });
      }
    });
    const network = Network.addNetworkStateListener((state) => {
      if (state.isConnected) {
        void flushQueuedLocations().catch((error: unknown) => {
          setMessage(error instanceof Error ? error.message : 'Queued GPS could not be uploaded.');
        });
      }
    });
    return () => {
      active = false;
      appState.remove();
      network.remove();
    };
  }, [refresh]);

  useEffect(() => {
    if (!user || !profile || !sharingSession || backgroundEnabled) return;
    let subscription: Location.LocationSubscription | undefined;
    let cancelled = false;
    Location.watchPositionAsync(
      locationOptions(sharingSession.scope),
      (location) => {
        void recordLocation(location, sharingSession).catch((error: unknown) => {
          setMessage(
            error instanceof Error
              ? `GPS is saved for retry: ${error.message}`
              : 'GPS is saved for retry.',
          );
        });
      },
    )
      .then((result) => {
        if (cancelled) result.remove();
        else subscription = result;
      })
      .catch((error: unknown) => {
        setMessage(error instanceof Error ? error.message : 'Foreground GPS could not start.');
      });
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [backgroundEnabled, profile, sharingSession, user]);

  async function submitLogin() {
    setBusy(true);
    setMessage('');
    try {
      const signedIn = await login(email, password);
      if (signedIn.role !== 'RIDER') {
        await logout();
        throw new Error('This app is for rider accounts. Customer accounts cannot share rider location.');
      }
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  }

  async function acceptJob(deliveryId: string) {
    setBusy(true);
    setMessage('');
    try {
      await courierApi(`rider/jobs/${deliveryId}/accept`, { method: 'POST' });
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Job could not be accepted.');
    } finally {
      setBusy(false);
    }
  }

  async function enableSharing(scope: LocationScope, deliveryId?: string) {
    const permission = await requestLocationPermissions();
    try {
      if (scope === 'DELIVERY' && deliveryId) {
      if (activeDelivery?.state === 'RIDER_ASSIGNED') {
        await courierApi(`rider/deliveries/${deliveryId}/state`, {
          method: 'POST',
          body: JSON.stringify({ state: 'RIDER_EN_ROUTE_TO_PICKUP' }),
        });
      }
      await courierApi(`rider/deliveries/${deliveryId}/location-sharing`, {
        method: 'POST',
        body: JSON.stringify({ enabled: true }),
      });
    }
    const startedInBackground = await startLocationUpdates(
      { scope, ...(deliveryId ? { deliveryId } : {}) },
      permission.backgroundGranted,
    );
    if (!startedInBackground && permission.backgroundGranted) {
      throw new Error('Background location updates could not be started.');
    }
    setBackgroundEnabled(startedInBackground);
    setSharingSession({ scope, ...(deliveryId ? { deliveryId } : {}) });
    setMessage(
      startedInBackground
        ? 'Location sharing is on. The operating system will continue updates in the background.'
        : 'Background location permission was not granted. Location will share only while the app stays open.',
    );
    await refresh();
  } catch (error) {
    let revokeError: unknown;
    if (scope === 'DELIVERY' && deliveryId) {
      try {
        await courierApi(`rider/deliveries/${deliveryId}/location-sharing`, {
          method: 'POST',
          body: JSON.stringify({ enabled: false }),
        });
      } catch (failure) {
        revokeError = failure;
      }
    }
    await stopLocationUpdates();
    setSharingSession(null);
    setBackgroundEnabled(false);
    if (revokeError) {
      throw new Error(
        `GPS was stopped on this device, but server revocation failed: ${
          revokeError instanceof Error ? revokeError.message : 'unknown API error'
        }`,
      );
    }
    throw error;
  }
  }

  async function resumeDeliverySharing() {
    if (!activeDelivery) return;
    try {
      const permission = await requestLocationPermissions();
      const startedInBackground = await startLocationUpdates(
        { scope: 'DELIVERY', deliveryId: activeDelivery.deliveryId },
        permission.backgroundGranted,
      );
      if (!startedInBackground && permission.backgroundGranted) {
        throw new Error('Background location updates could not be restarted.');
      }
      setBackgroundEnabled(startedInBackground);
      setSharingSession({ scope: 'DELIVERY', deliveryId: activeDelivery.deliveryId });
      setMessage(
        startedInBackground
          ? 'Location sharing resumed in the background.'
          : 'Location sharing resumed while the app stays open.',
      );
    } catch (error) {
      await stopLocationUpdates();
      setMessage(error instanceof Error ? error.message : 'Location sharing could not resume.');
    }
  }

  async function stopSharing() {
    setBusy(true);
    const activeSession = sharingSession;
    try {
      await stopLocationUpdates();
      setSharingSession(null);
      setBackgroundEnabled(false);
      if (activeSession?.scope === 'DELIVERY' && activeSession.deliveryId) {
        await courierApi(
          `rider/deliveries/${activeSession.deliveryId}/location-sharing`,
          { method: 'POST', body: JSON.stringify({ enabled: false }) },
        );
      }
      if (activeSession?.scope === 'AVAILABILITY') {
        await courierApi('rider/availability', {
          method: 'POST',
          body: JSON.stringify({ available: false }),
        });
        setProfile((current) => current && { ...current, available: false });
      }
      setMessage('Location sharing is off.');
      await refresh();
    } catch (error) {
      setMessage(
        `GPS stopped on this device, but server revocation failed. Contact dispatch to confirm tracking is closed. ${
          error instanceof Error ? error.message : ''
        }`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function toggleAvailability() {
    if (!profile) return;
    setBusy(true);
    setMessage('');
    try {
      if (profile.available) {
        if (sharingSession?.scope === 'AVAILABILITY') {
          await stopLocationUpdates();
          setSharingSession(null);
          setBackgroundEnabled(false);
        }
        await courierApi('rider/availability', {
          method: 'POST',
          body: JSON.stringify({ available: false }),
        });
      } else {
        const permission = await requestLocationPermissions();
        await courierApi('rider/availability', {
          method: 'POST',
          body: JSON.stringify({ available: true }),
        });
        try {
          const startedInBackground = await startLocationUpdates(
            { scope: 'AVAILABILITY' },
            permission.backgroundGranted,
          );
          if (!startedInBackground && permission.backgroundGranted) {
            throw new Error('Background location updates could not be started.');
          }
          setBackgroundEnabled(startedInBackground);
          setSharingSession({ scope: 'AVAILABILITY' });
          setMessage(
            startedInBackground
              ? 'Availability is on. Your location is visible only to authorized dispatch.'
              : 'Availability is on, but background GPS permission was not granted.',
          );
        } catch (error) {
          await stopLocationUpdates();
          await courierApi('rider/availability', {
            method: 'POST',
            body: JSON.stringify({ available: false }),
          });
          throw error;
        }
      }
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Availability could not be changed.');
    } finally {
      setBusy(false);
    }
  }

  async function updateDeliveryState(state: DeliveryState) {
    if (!activeDelivery) return;
    setBusy(true);
    setMessage('');
    try {
      await courierApi(`rider/deliveries/${activeDelivery.deliveryId}/state`, {
        method: 'POST',
        body: JSON.stringify({ state }),
      });
      if (['DELIVERED', 'CANCELLED', 'RETURNED'].includes(state)) {
        await stopLocationUpdates();
        setSharingSession(null);
        setBackgroundEnabled(false);
      }
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Delivery status could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  async function uploadProof() {
    if (!activeDelivery) return;
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setMessage('Camera access is required to capture proof of delivery.');
      return;
    }
    const image = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.75,
      base64: false,
    });
    if (image.canceled || !image.assets[0]) return;

    setBusy(true);
    setMessage('');
    try {
      const imageResponse = await fetch(image.assets[0].uri);
      const imageBlob = await imageResponse.blob();
      const digest = new Uint8Array(
        await Crypto.digest(
          Crypto.CryptoDigestAlgorithm.SHA256,
          await imageBlob.arrayBuffer(),
        ),
      );
      const checksum = bytesToBase64(digest);
      const upload = await courierApi<{
        uploadId: string;
        uploadUrl: string;
        requiredHeaders: Record<string, string>;
      }>(`rider/deliveries/${activeDelivery.deliveryId}/proof/upload-url`, {
        method: 'POST',
        body: JSON.stringify({
          contentType: 'image/jpeg',
          fileName: `delivery-${activeDelivery.deliveryId}.jpg`,
          checksum,
        }),
      });
      const put = await fetch(upload.uploadUrl, {
        method: 'PUT',
        headers: upload.requiredHeaders,
        body: imageBlob,
      });
      if (!put.ok) throw new Error(`Proof upload failed (${put.status}).`);
      await courierApi(
        `rider/deliveries/${activeDelivery.deliveryId}/proof/complete`,
        { method: 'POST', body: JSON.stringify({ uploadId: upload.uploadId }) },
      );
      setMessage('Proof of delivery uploaded and verified. Confirm delivery to finish.');
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Proof upload could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  async function createHandover() {
    if (!activeDelivery || !handoverTarget) return;
    setBusy(true);
    try {
      await courierApi(
        `rider/deliveries/${activeDelivery.deliveryId}/handovers`,
        { method: 'POST', body: JSON.stringify({ toRiderId: handoverTarget }) },
      );
      setMessage('Handover request sent. The receiving rider must confirm custody.');
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Handover could not be requested.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmHandover(handoverId: string) {
    setBusy(true);
    try {
      await courierApi(`rider/handovers/${handoverId}/confirm`, { method: 'POST' });
      await stopLocationUpdates();
      setSharingSession(null);
      setBackgroundEnabled(false);
      setMessage('Parcel custody transferred. Start sharing again for your new assignment.');
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Handover confirmation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    try {
      if (activeDelivery?.trackingEnabled) {
        await courierApi(`rider/deliveries/${activeDelivery.deliveryId}/location-sharing`, {
          method: 'POST',
          body: JSON.stringify({ enabled: false }),
        });
      }
      if (profile?.available) {
        await courierApi('rider/availability', {
          method: 'POST',
          body: JSON.stringify({ available: false }),
        });
      }
      await stopLocationUpdates();
      await logout();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Sign out could not revoke the session.');
    } finally {
      setUser(null);
      setProfile(null);
      setActiveDelivery(null);
      setSharingSession(null);
      setBackgroundEnabled(false);
    }
  }

  const routeCoordinates = useMemo(
    () =>
      activeDelivery?.route?.encodedPolyline
        ? decodePolyline(activeDelivery.route.encodedPolyline)
        : [],
    [activeDelivery],
  );
  const hasMapPoints = Boolean(activeDelivery);

  const signedIn = Boolean(user && profile);
  useEffect(() => {
    if (!signedIn) return;
    entranceOpacity.setValue(0);
    entranceTranslate.setValue(8);
    let mounted = true;
    const start = () => {
      if (!mounted) return;
      Animated.parallel([
        Animated.timing(entranceOpacity, { toValue: 1, duration: 240, useNativeDriver: true }),
        Animated.timing(entranceTranslate, { toValue: 0, duration: 240, useNativeDriver: true }),
      ]).start();
    };
    if (AccessibilityInfo.isReduceMotionEnabled) {
      Promise.resolve(AccessibilityInfo.isReduceMotionEnabled())
        .then((reduce) => {
          if (!mounted) return;
          if (reduce) {
            entranceOpacity.setValue(1);
            entranceTranslate.setValue(0);
            return;
          }
          start();
        })
        .catch(() => {
          if (!mounted) return;
          entranceOpacity.setValue(1);
          entranceTranslate.setValue(0);
        });
    } else {
      start();
    }
    return () => {
      mounted = false;
    };
  }, [signedIn, entranceOpacity, entranceTranslate]);

  if (!user || !profile) {
    return (
      <View style={styles.screen}>
        <StatusBar style="light" />
        <ScrollView contentContainerStyle={styles.authContent} keyboardShouldPersistTaps="handled">
          <Pressable onPress={onClose} style={styles.backButton}>
            <Text style={styles.backButtonText}>Back to COURIER</Text>
          </Pressable>
          <View style={styles.card}>
            <Text style={styles.eyebrow}>COURIER RIDERS</Text>
            <Text style={styles.title}>Your next route starts here.</Text>
            <Text style={styles.bodyText}>
              Rider accounts are created by COURIER operations. Sign in to manage assignments and permissioned location sharing.
            </Text>
            <TextInput
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              onChangeText={setEmail}
              placeholder="Email address"
              placeholderTextColor="#8197B5"
              style={styles.input}
              value={email}
            />
            <TextInput
              autoCapitalize="none"
              autoComplete="current-password"
              onChangeText={setPassword}
              onSubmitEditing={() => void submitLogin()}
              placeholder="Password"
              placeholderTextColor="#8197B5"
              secureTextEntry
              style={styles.input}
              value={password}
            />
            <ActionButton
              disabled={busy || !email || !password}
              label={busy ? 'Signing in…' : 'Sign in as rider'}
              onPress={() => void submitLogin()}
            />
            <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text>
          </View>
        </ScrollView>
      </View>
    );
  }

  const nextState = activeDelivery ? nextStates[activeDelivery.state] : undefined;
  const canStartSharing =
    !!activeDelivery &&
    ['RIDER_ASSIGNED', 'RIDER_EN_ROUTE_TO_PICKUP', 'RIDER_ARRIVED_AT_PICKUP',
      'PARCEL_PICKED_UP', 'IN_TRANSIT', 'RIDER_ARRIVED_AT_DESTINATION']
      .includes(activeDelivery.state);
  const parcelFacts = activeDelivery
    ? [
        typeof activeDelivery.weightKg === 'number' ? activeDelivery.weightKg + ' kg' : null,
        activeDelivery.size ? 'Size ' + activeDelivery.size : null,
        typeof activeDelivery.quotedTotalMinor === 'number' && activeDelivery.quotedCurrency
          ? 'Quoted ' + formatQuotedTotal(activeDelivery.quotedCurrency, activeDelivery.quotedTotalMinor)
          : null,
      ].filter((part): part is string => part !== null)
    : [];

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <Animated.View style={[styles.flex, { opacity: entranceOpacity, transform: [{ translateY: entranceTranslate }] }]}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View style={styles.headerIdentity}>
            <View style={styles.headerLogoWrap}>
              <Image
                accessibilityLabel="COURIER Global Logistics"
                source={require('../assets/courier-global-logistics.png')}
                style={styles.headerLogo}
              />
            </View>
            <View>
              <Text style={styles.eyebrow}>COURIER RIDERS</Text>
              <Text style={styles.headerName}>Hi, {profile.publicName}</Text>
            </View>
          </View>
          <Pressable onPress={() => void signOut()} style={styles.headerButton}>
            <Text style={styles.headerButtonText}>Sign out</Text>
          </Pressable>
        </View>

        <View style={styles.card}>
          <View style={styles.availabilityRow}>
            <View style={styles.flex}>
              <Text style={styles.sectionTitle}>Availability mode</Text>
              <Text style={styles.bodyText}>
                When on duty, dispatch may see your location. This is separate from delivery tracking.
              </Text>
            </View>
            <View style={[styles.statusDot, profile.available && styles.statusDotOn]} />
          </View>
          <ActionButton
            disabled={busy || Boolean(activeDelivery)}
            label={profile.available ? 'Go off duty' : 'Go on duty'}
            onPress={() => void toggleAvailability()}
            secondary={profile.available}
          />
          {profile.available && sharingSession?.scope === 'AVAILABILITY' && (
            <Text style={styles.sharingText}>
              Availability location sharing is on{backgroundEnabled ? ' in the background' : ' while the app is open'}.
            </Text>
          )}
        </View>

        {activeDelivery ? (
          <View style={styles.card}>
            <Text style={styles.eyebrow}>ACTIVE DELIVERY · {activeDelivery.trackingCode}</Text>
            <View style={styles.stateRow}>
              <Text style={styles.sectionTitle}>{stateTitles[activeDelivery.state]}</Text>
              <View style={styles.statePill}>
                <View style={[styles.statePillDot, activeDelivery.trackingEnabled && styles.statePillDotOn]} />
                <Text style={styles.statePillText}>
                  {activeDelivery.trackingEnabled ? 'Tracking live' : 'Tracking off'}
                </Text>
              </View>
            </View>
            {activeDelivery.description && (
              <Text style={styles.bodyText}>Parcel: {activeDelivery.description}</Text>
            )}
            {parcelFacts.length > 0 && (
              <Text style={styles.bodyText}>{parcelFacts.join(' · ')}</Text>
            )}
            <Text style={styles.addressLabel}>PICKUP</Text>
            <Text style={styles.address}>{activeDelivery.pickupAddress}</Text>
            {activeDelivery.pickupContactName && (
              <Text style={styles.bodyText}>
                {activeDelivery.pickupContactName}
                {activeDelivery.pickupContactPhone ? ` · ${activeDelivery.pickupContactPhone}` : ''}
              </Text>
            )}
            {activeDelivery.pickupContactPhone && (
              <Pressable
                onPress={() => void Linking.openURL(`tel:${activeDelivery.pickupContactPhone}`)}
                style={styles.inlineLink}
              >
                <Text style={styles.inlineLinkText}>Call pickup contact</Text>
              </Pressable>
            )}
            <Text style={styles.addressLabel}>DESTINATION</Text>
            <Text style={styles.address}>{activeDelivery.destinationAddress}</Text>
            {activeDelivery.destinationContactName && (
              <Text style={styles.bodyText}>
                {activeDelivery.destinationContactName}
                {activeDelivery.destinationContactPhone ? ` · ${activeDelivery.destinationContactPhone}` : ''}
              </Text>
            )}
            {activeDelivery.destinationContactPhone && (
              <Pressable
                onPress={() => void Linking.openURL(`tel:${activeDelivery.destinationContactPhone}`)}
                style={styles.inlineLink}
              >
                <Text style={styles.inlineLinkText}>Call delivery contact</Text>
              </Pressable>
            )}
            {activeDelivery.deliveryInstructions && (
              <View style={styles.instructionBox}>
                <Text style={styles.addressLabel}>DELIVERY INSTRUCTIONS</Text>
                <Text style={styles.bodyText}>{activeDelivery.deliveryInstructions}</Text>
              </View>
            )}

            {hasMapPoints && (
              <View style={styles.mapFrame}>
                <MapView
                  accessibilityLabel="Active delivery map"
                  initialRegion={{
                    latitude: activeDelivery.latitude ?? activeDelivery.pickupLatitude,
                    longitude: activeDelivery.longitude ?? activeDelivery.pickupLongitude,
                    latitudeDelta: 0.06,
                    longitudeDelta: 0.06,
                  }}
                  provider={PROVIDER_GOOGLE}
                  style={styles.map}
                >
                  <Marker
                    coordinate={{
                      latitude: activeDelivery.pickupLatitude,
                      longitude: activeDelivery.pickupLongitude,
                    }}
                    title="Pickup"
                    pinColor="#60A5FA"
                  />
                  <Marker
                    coordinate={{
                      latitude: activeDelivery.destinationLatitude,
                      longitude: activeDelivery.destinationLongitude,
                    }}
                    title="Destination"
                    pinColor="#FF6B16"
                  />
                  {activeDelivery.latitude !== null && activeDelivery.longitude !== null && (
                    <Marker
                      coordinate={{
                        latitude: activeDelivery.latitude,
                        longitude: activeDelivery.longitude,
                      }}
                      title="Your current device location"
                      pinColor="#4ADE80"
                    />
                  )}
                  {routeCoordinates.length > 1 && (
                    <Polyline
                      coordinates={routeCoordinates}
                      strokeColor="#FF6B16"
                      strokeWidth={4}
                    />
                  )}
                </MapView>
                {activeDelivery.routeUnavailableReason && (
                  <Text style={styles.mapHint}>Maps routing is not configured.</Text>
                )}
                {activeDelivery.route && (
                  <Text style={styles.mapHint}>
                    Provider route: {readableDistance(activeDelivery.route.distanceMeters)} · {readableDuration(activeDelivery.route.durationSeconds)}
                  </Text>
                )}
              </View>
            )}

            <View style={styles.sharingBanner}>
              <View style={[styles.statusDot, activeDelivery.trackingEnabled && styles.statusDotOn]} />
              <Text style={styles.sharingText}>
                {activeDelivery.trackingEnabled
                  ? `Location sharing is on${backgroundEnabled ? ' in background' : ' while this app is open'}.`
                  : 'Location is not being shared for this delivery.'}
              </Text>
            </View>

            {canStartSharing && !activeDelivery.trackingEnabled && (
              <ActionButton
                disabled={busy}
                label="Start delivery and share location"
                onPress={() => void enableSharing('DELIVERY', activeDelivery.deliveryId).catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Location sharing could not start.'))}
              />
            )}
            {activeDelivery.trackingEnabled && sharingSession?.scope === 'DELIVERY' && (
              <ActionButton
                disabled={busy}
                label="Pause location sharing"
                onPress={() => void stopSharing()}
                secondary
              />
            )}
            {activeDelivery.trackingEnabled && !sharingSession && (
              <ActionButton
                disabled={busy}
                label="Resume location sharing"
                onPress={() => void resumeDeliverySharing()}
                secondary
              />
            )}
            {activeDelivery.state === 'RIDER_ARRIVED_AT_DESTINATION' && (
              <>
                <ActionButton
                  disabled={busy}
                  label="Capture and upload proof"
                  onPress={() => void uploadProof()}
                  secondary
                />
                <ActionButton
                  disabled={busy || !activeDelivery.proofUploaded}
                  label="Confirm delivery"
                  onPress={() => void updateDeliveryState('DELIVERED')}
                />
              </>
            )}
            {nextState && (
              <ActionButton
                disabled={busy || !activeDelivery.trackingEnabled}
                label={`Confirm: ${stateTitles[nextState]}`}
                onPress={() => void updateDeliveryState(nextState)}
                secondary
              />
            )}
            <Pressable
              onPress={() => {
                const destination =
                  activeDelivery.routeTarget === 'PICKUP'
                    ? `${activeDelivery.pickupLatitude},${activeDelivery.pickupLongitude}`
                    : `${activeDelivery.destinationLatitude},${activeDelivery.destinationLongitude}`;
                void Linking.openURL(
                  `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}&travelmode=driving`,
                );
              }}
              style={styles.inlineLink}
            >
              <Text style={styles.inlineLinkText}>Open navigation</Text>
            </Pressable>

            {colleagues.length > 0 && (
              <View style={styles.handoverBox}>
                <Text style={styles.addressLabel}>TRANSFER PARCEL CUSTODY</Text>
                {colleagues.map((colleague) => (
                  <Pressable
                    key={colleague.riderId}
                    onPress={() => setHandoverTarget(colleague.riderId)}
                    style={[
                      styles.choice,
                      handoverTarget === colleague.riderId && styles.choiceSelected,
                    ]}
                  >
                    <Text style={styles.choiceText}>{colleague.publicName}</Text>
                  </Pressable>
                ))}
                <ActionButton
                  disabled={busy || !handoverTarget}
                  label="Request handover"
                  onPress={() => void createHandover()}
                  secondary
                />
              </View>
            )}
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.eyebrow}>DELIVERY JOBS</Text>
            <Text style={styles.sectionTitle}>Available for you.</Text>
            {jobs.length === 0 && (
              <Text style={styles.bodyText}>
                No jobs are currently available. You must be on duty to receive offers.
              </Text>
            )}
            {jobs.map((job) => (
              <View key={job.deliveryId} style={styles.jobRow}>
                <View style={styles.flex}>
                  <Text style={styles.jobTitle}>{job.trackingCode}</Text>
                  <Text style={styles.bodyText}>Created {new Date(job.createdAt).toLocaleString()}</Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy || !profile.available}
                  onPress={() => void acceptJob(job.deliveryId)}
                  style={[styles.acceptButton, (!profile.available || busy) && styles.disabled]}
                >
                  <Text style={styles.acceptText}>Accept</Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}

        {handovers.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.eyebrow}>PARCEL HANDOVERS</Text>
            <Text style={styles.sectionTitle}>Confirm custody received.</Text>
            {handovers.map((handover) => (
              <View key={handover.handoverId} style={styles.jobRow}>
                <View style={styles.flex}>
                  <Text style={styles.jobTitle}>{handover.trackingCode}</Text>
                  <Text style={styles.bodyText}>
                    From {handover.fromRiderName}{handover.notes ? ` · ${handover.notes}` : ''}
                  </Text>
                </View>
                <Pressable
                  disabled={busy}
                  onPress={() => void confirmHandover(handover.handoverId)}
                  style={styles.acceptButton}
                >
                  <Text style={styles.acceptText}>Confirm</Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}

        <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text>
        <Text style={styles.privacy}>
          A customer sees only the assigned carrier during an active delivery. Availability locations are visible only to authorized dispatch. Parcel GPS is not available unless a separate device is installed.
        </Text>
        <Pressable onPress={onClose} style={styles.backButton}>
          <Text style={styles.backButtonText}>Back to COURIER</Text>
        </Pressable>
      </ScrollView>
      </Animated.View>
    </View>
  );
}

function ActionButton({
  label,
  onPress,
  disabled,
  secondary,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.actionButton,
        secondary && styles.secondaryButton,
        disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.actionText, secondary && styles.secondaryText]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: palette.navy },
  headerIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerLogoWrap: {
    backgroundColor: palette.white,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
  },
  headerLogo: {
    height: 26,
    width: 40,
    resizeMode: 'contain',
  },
  stateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  statePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: palette.surfaceOnDark,
    marginTop: 9,
    marginBottom: 8,
  },
  statePillDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: palette.whiteMutedOnDark,
  },
  statePillDotOn: {
    backgroundColor: palette.success,
  },
  statePillText: {
    color: palette.inkOnDark,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  content: {
    width: '100%',
    maxWidth: 620,
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingTop: 35,
    paddingBottom: 52,
  },
  authContent: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 620,
    alignSelf: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingTop: 45,
    paddingBottom: 45,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 20,
    paddingBottom: 15,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: palette.lineOnDark,
  },
  headerName: { marginTop: 5, color: palette.inkOnDark, fontSize: 20, fontWeight: '700' },
  headerButton: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: palette.lineOnDark,
    borderRadius: 10,
    backgroundColor: palette.surfaceOnDark,
  },
  headerButtonText: { color: palette.inkOnDark, fontSize: 11, fontWeight: '600' },
  card: {
    marginBottom: 14,
    padding: 18,
    borderWidth: 1,
    borderColor: palette.lineOnDark,
    borderRadius: 19,
    backgroundColor: palette.surfaceOnDark,
    shadowColor: '#000000',
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  eyebrow: { color: palette.mutedOnDark, fontSize: 9, fontWeight: '700', letterSpacing: 1.5 },
  title: {
    marginTop: 14,
    color: palette.inkOnDark,
    fontSize: 38,
    fontWeight: '700',
    letterSpacing: -1.8,
    lineHeight: 42,
  },
  sectionTitle: {
    marginTop: 9,
    marginBottom: 8,
    color: palette.inkOnDark,
    fontSize: 21,
    fontWeight: '600',
    letterSpacing: -0.5,
  },
  bodyText: { marginTop: 5, color: palette.mutedOnDark, fontSize: 12, lineHeight: 19 },
  input: {
    minHeight: 47,
    marginTop: 12,
    paddingHorizontal: 13,
    borderWidth: 1,
    borderColor: palette.lineOnDark,
    borderRadius: 11,
    color: palette.inkOnDark,
    backgroundColor: palette.inputOnDark,
    fontSize: 13,
  },
  actionButton: {
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    paddingHorizontal: 14,
    borderRadius: 11,
    backgroundColor: palette.orange,
    shadowColor: palette.orange,
    shadowOpacity: 0.28,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  actionText: { color: palette.navy, fontSize: 12, fontWeight: '700' },
  secondaryButton: {
    borderWidth: 1,
    borderColor: palette.lineOnDark,
    backgroundColor: palette.surfaceOnDark,
  },
  secondaryText: { color: palette.inkOnDark },
  disabled: { opacity: 0.48 },
  message: { marginTop: 11, color: palette.mutedOnDark, fontSize: 11, lineHeight: 17 },
  availabilityRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  flex: { flex: 1 },
  statusDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: 'rgba(247, 250, 255, 0.35)' },
  statusDotOn: {
    backgroundColor: palette.success,
    shadowColor: palette.success,
    shadowOpacity: 0.6,
    shadowRadius: 6,
  },
  addressLabel: {
    marginTop: 18,
    color: palette.mutedOnDark,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.3,
  },
  address: { marginTop: 5, color: palette.inkOnDark, fontSize: 12, lineHeight: 18 },
  inlineLink: { alignSelf: 'flex-start', marginTop: 9, paddingVertical: 5 },
  inlineLinkText: { color: palette.orange, fontSize: 11, fontWeight: '700' },
  instructionBox: {
    marginTop: 16,
    padding: 12,
    borderRadius: 11,
    backgroundColor: palette.inputOnDark,
  },
  mapFrame: {
    height: 290,
    marginTop: 17,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: palette.lineOnDark,
    borderRadius: 15,
    backgroundColor: palette.brandNavy,
  },
  map: { flex: 1 },
  mapHint: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    color: palette.mutedOnDark,
    backgroundColor: palette.brandNavy,
    fontSize: 10,
  },
  sharingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    marginTop: 17,
    padding: 11,
    borderRadius: 10,
    backgroundColor: palette.inputOnDark,
  },
  sharingText: { flex: 1, marginTop: 9, color: palette.mutedOnDark, fontSize: 10, lineHeight: 15 },
  jobRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 15,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: palette.lineOnDark,
  },
  jobTitle: { color: palette.inkOnDark, fontSize: 13, fontWeight: '700' },
  acceptButton: {
    minHeight: 37,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 13,
    borderRadius: 9,
    backgroundColor: palette.orange,
    shadowColor: palette.orange,
    shadowOpacity: 0.26,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  acceptText: { color: palette.navy, fontSize: 11, fontWeight: '700' },
  handoverBox: {
    marginTop: 18,
    paddingTop: 15,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: palette.lineOnDark,
  },
  choice: {
    marginTop: 7,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(225, 238, 255, 0.15)',
    borderRadius: 9,
  },
  choiceSelected: { borderColor: palette.orange, backgroundColor: palette.orangeSoft },
  choiceText: { color: palette.inkOnDark, fontSize: 11 },
  privacy: { marginTop: 18, color: palette.mutedOnDark, fontSize: 10, lineHeight: 16 },
  backButton: { alignSelf: 'flex-start', marginBottom: 20, paddingVertical: 8 },
  backButtonText: { color: palette.orange, fontSize: 12, fontWeight: '600' },
});


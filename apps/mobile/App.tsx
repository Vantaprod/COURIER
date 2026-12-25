import { BlurView } from 'expo-blur';
import { StatusBar } from 'expo-status-bar';
import { type ComponentRef, useRef, useState } from 'react';
import RiderConsole from './src/RiderConsole';
import { palette } from './src/theme';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

const services = [
  {
    label: 'FOR EVERYDAY',
    title: 'Personal deliveries',
    description: 'Send the things that matter with a delivery experience that feels effortless.',
    number: '01',
  },
  {
    label: 'FOR BUSINESS',
    title: 'Business logistics',
    description: 'A more considered way to move orders and keep customers in the loop.',
    number: '02',
  },
  {
    label: 'FOR RIDERS',
    title: 'The rider network',
    description: 'Join the people helping their cities move forward, one delivery at a time.',
    number: '03',
  },
];

export default function App() {
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingMessage, setTrackingMessage] = useState('');
  const [riderMode, setRiderMode] = useState(false);
  const trackingInput = useRef<ComponentRef<typeof TextInput>>(null);

  if (riderMode) {
    return <RiderConsole onClose={() => setRiderMode(false)} />;
  }

  function handleTrack() {
    if (!trackingNumber.trim()) {
      setTrackingMessage('Enter a tracking number to continue.');
      trackingInput.current?.focus();
      return;
    }

    setTrackingMessage('Customer tracking requires signing in on the COURIER website.');
  }

  return (
    <View style={styles.screen}>
      <View style={styles.backgroundGlowTop} />
      <View style={styles.backgroundGlowBottom} />
      <StatusBar style="light" />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={styles.brand}>
            <Image
              accessibilityLabel="COURIER Global Logistics"
              source={require('./assets/courier-global-logistics.png')}
              style={styles.brandLogo}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => trackingInput.current?.focus()}
            style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
          >
            <Text style={styles.headerButtonText}>Track a parcel</Text>
            <Text style={styles.buttonArrow}>+</Text>
          </Pressable>
        </View>

        <View style={styles.hero}>
          <View style={styles.eyebrow}>
            <View style={styles.liveDot} />
            <Text style={styles.eyebrowText}>LOGISTICS, IN A NEW LIGHT</Text>
          </View>
          <Text style={styles.title}>
            Deliver faster.{'\n'}
            <Text style={styles.titleAccent}>Further, with care.</Text>
          </Text>
          <Text style={styles.heroText}>
            Thoughtful delivery for everyday life and ambitious businesses.
            Wherever it needs to go, let&apos;s move it forward.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => trackingInput.current?.focus()}
            style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
          >
            <Text style={styles.primaryButtonText}>Track your package</Text>
            <Text style={styles.darkArrow}>+</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setRiderMode(true)}
            style={styles.riderLink}
          >
            <Text style={styles.riderLinkText}>COURIER rider sign in <Text style={styles.buttonArrow}>→</Text></Text>
          </Pressable>

          <View style={styles.heroArt}>
            <View style={styles.artHalo} />
            <View style={styles.artOrbit} />
            <View style={styles.artLabel}>
              <BlurView intensity={32} tint="dark" style={styles.artLabelBlur}>
                <View style={styles.labelIcon}>
                  <Text style={styles.labelIconText}>C</Text>
                </View>
                <View>
                  <Text style={styles.artLabelTitle}>Made to move</Text>
                  <Text style={styles.artLabelCaption}>Delivery, thoughtfully done</Text>
                </View>
              </BlurView>
            </View>
            <View style={styles.route}>
              <View style={styles.routeStart} />
              <View style={styles.routeEnd} />
            </View>
            <View style={styles.city}>
              <View style={[styles.building, styles.buildingOne]} />
              <View style={[styles.building, styles.buildingTwo]} />
              <View style={[styles.building, styles.buildingThree]} />
              <View style={[styles.building, styles.buildingFour]} />
              <View style={styles.street} />
            </View>
            <View style={styles.van}>
              <View style={styles.vanCargo}>
                <View style={styles.vanBadge}>
                  <Text style={styles.vanBadgeText}>C</Text>
                </View>
                <View style={styles.vanStripe} />
              </View>
              <View style={styles.vanCab}>
                <View style={styles.vanWindow} />
              </View>
              <View style={[styles.wheel, styles.wheelOne]} />
              <View style={[styles.wheel, styles.wheelTwo]} />
            </View>
            <View style={styles.artNote}>
              <BlurView intensity={28} tint="dark" style={styles.artNoteBlur}>
                <View style={styles.noteIcon}>
                  <Text style={styles.noteNumber}>01</Text>
                </View>
                <View>
                  <Text style={styles.noteCaption}>THE PROMISE</Text>
                  <Text style={styles.noteTitle}>There when it matters</Text>
                </View>
              </BlurView>
            </View>
            <Text style={styles.artFoot}>A BETTER WAY TO GET THERE</Text>
          </View>
        </View>

        <View style={styles.trackingCard}>
          <Text style={styles.sectionEyebrow}>YOUR DELIVERY, IN VIEW</Text>
          <Text style={styles.sectionTitle}>Every mile, a little clearer.</Text>
          <Text style={styles.cardDescription}>
            Have a tracking number? Enter it to check your delivery.
          </Text>
          <Text style={styles.inputLabel}>TRACKING NUMBER</Text>
          <TextInput
            ref={trackingInput}
            accessibilityLabel="Tracking number"
            autoCapitalize="characters"
            autoCorrect={false}
            onChangeText={(value) => {
              setTrackingNumber(value);
              setTrackingMessage('');
            }}
            onSubmitEditing={handleTrack}
            placeholder="e.g. CR-123456"
            placeholderTextColor="#8197B5"
            returnKeyType="search"
            style={styles.input}
            value={trackingNumber}
          />
          <Pressable
            accessibilityRole="button"
            onPress={handleTrack}
            style={({ pressed }) => [styles.trackButton, pressed && styles.pressed]}
          >
            <Text style={styles.trackButtonText}>Track parcel</Text>
            <Text style={styles.darkArrow}>+</Text>
          </Pressable>
          <Text accessibilityLiveRegion="polite" style={styles.statusText}>
            {trackingMessage ||
              'Tracking connects to live shipment updates when available.'}
          </Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionEyebrow}>ONE PARTNER, MANY JOURNEYS</Text>
          <Text style={styles.sectionTitle}>Moving life forward.</Text>
          <Text style={styles.sectionDescription}>
            From a single parcel to a growing operation, a more human delivery
            experience starts here.
          </Text>
          {services.map((service) => (
            <View key={service.number} style={styles.serviceCard}>
              <BlurView intensity={22} tint="dark" style={styles.serviceBlur}>
                <View style={styles.serviceTop}>
                  <Text style={styles.serviceLabel}>{service.label}</Text>
                  <Text style={styles.serviceNumber}>{service.number}</Text>
                </View>
                <View style={styles.serviceAccent} />
                <Text style={styles.serviceTitle}>{service.title}</Text>
                <Text style={styles.serviceDescription}>
                  {service.description}
                </Text>
              </BlurView>
            </View>
          ))}
        </View>

        <View style={styles.processCard}>
          <Text style={styles.sectionEyebrow}>A CLEARER JOURNEY</Text>
          <Text style={styles.sectionTitle}>Simple from the first step.</Text>
          <View style={styles.step}>
            <Text style={styles.stepNumber}>01</Text>
            <View style={styles.stepCopy}>
              <Text style={styles.stepTitle}>Tell us where it&apos;s going</Text>
              <Text style={styles.stepText}>
                Start with the delivery details and choose what works for you.
              </Text>
            </View>
          </View>
          <View style={styles.step}>
            <Text style={styles.stepNumber}>02</Text>
            <View style={styles.stepCopy}>
              <Text style={styles.stepTitle}>We get it moving</Text>
              <Text style={styles.stepText}>
                Your parcel is matched with the right delivery journey.
              </Text>
            </View>
          </View>
          <View style={[styles.step, styles.lastStep]}>
            <Text style={styles.stepNumber}>03</Text>
            <View style={styles.stepCopy}>
              <Text style={styles.stepTitle}>Stay in the know</Text>
              <Text style={styles.stepText}>
                Follow along and know what to expect at every step.
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.footer}>
          <View style={styles.brand}>
            <Image
              accessibilityLabel="COURIER Global Logistics"
              source={require('./assets/courier-global-logistics.png')}
              style={styles.brandLogo}
            />
          </View>
          <Text style={styles.footerText}>Delivery, moving forward.</Text>
          <Text style={styles.footerText}>Business logistics · Rider network</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    overflow: 'hidden',
    backgroundColor: palette.navy,
  },
  backgroundGlowTop: {
    position: 'absolute',
    top: -60,
    right: -80,
    width: 290,
    height: 290,
    borderRadius: 145,
    backgroundColor: 'rgba(42, 119, 207, 0.18)',
  },
  backgroundGlowBottom: {
    position: 'absolute',
    top: 490,
    left: -150,
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor: 'rgba(26, 91, 166, 0.11)',
  },
  content: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 42,
  },
  header: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(222, 237, 255, 0.13)',
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  brandMark: {
    width: 27,
    height: 27,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(238, 247, 255, 0.6)',
    borderRadius: 8,
    backgroundColor: 'rgba(197, 226, 255, 0.12)',
    transform: [{ rotate: '-8deg' }],
  },
  brandMarkLine: {
    width: 14,
    height: 14,
    borderWidth: 2,
    borderTopColor: '#F7FAFF',
    borderLeftColor: '#F7FAFF',
    borderBottomColor: '#F7FAFF',
    borderRightColor: palette.orange,
    borderRadius: 5,
  },
  brandMarkDot: {
    position: 'absolute',
    right: 3,
    bottom: 3,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: palette.orange,
  },
  brandText: {
    color: '#F7FAFF',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 1.7,
  },
  headerButton: {
    minHeight: 35,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: 'rgba(225, 238, 255, 0.22)',
    borderRadius: 11,
    backgroundColor: 'rgba(224, 239, 255, 0.08)',
  },
  headerButtonText: {
    color: '#E7F0FE',
    fontSize: 11,
    fontWeight: '600',
  },
  buttonArrow: {
    color: palette.orange,
    fontSize: 15,
    fontWeight: '600',
  },
  hero: {
    paddingTop: 40,
  },
  eyebrow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    marginBottom: 19,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#FF9655',
  },
  eyebrowText: {
    color: palette.mutedOnDark,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.6,
  },
  title: {
    color: '#F7FAFF',
    fontSize: 48,
    fontWeight: '700',
    letterSpacing: -2.9,
    lineHeight: 50,
  },
  titleAccent: {
    color: palette.orange,
  },
  heroText: {
    maxWidth: 450,
    marginTop: 17,
    color: palette.mutedOnDark,
    fontSize: 14,
    lineHeight: 23,
  },
  primaryButton: {
    minHeight: 46,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginTop: 22,
    paddingHorizontal: 15,
    borderRadius: 12,
    backgroundColor: palette.orange,
  },
  primaryButtonText: {
    color: palette.navy,
    fontSize: 12,
    fontWeight: '700',
  },
  darkArrow: {
    color: palette.navy,
    fontSize: 15,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.78,
  },
  riderLink: {
    alignSelf: 'flex-start',
    marginTop: 17,
    paddingVertical: 8,
  },
  riderLinkText: {
    color: palette.mutedOnDark,
    fontSize: 12,
    fontWeight: '600',
  },
  heroArt: {
    position: 'relative',
    height: 330,
    marginTop: 27,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(210, 230, 255, 0.18)',
    borderRadius: 24,
    backgroundColor: 'rgba(138, 187, 241, 0.09)',
  },
  artHalo: {
    position: 'absolute',
    top: -30,
    right: -20,
    width: 210,
    height: 210,
    borderWidth: 1,
    borderColor: 'rgba(184, 219, 255, 0.12)',
    borderRadius: 110,
    backgroundColor: 'rgba(98, 172, 255, 0.07)',
  },
  artOrbit: {
    position: 'absolute',
    top: 96,
    left: 80,
    width: 270,
    height: 108,
    borderWidth: 1,
    borderColor: 'rgba(132, 192, 255, 0.17)',
    borderRadius: 150,
    transform: [{ rotate: '-18deg' }],
  },
  artLabel: {
    position: 'absolute',
    top: 15,
    left: 13,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(225, 239, 255, 0.22)',
    borderRadius: 13,
  },
  artLabelBlur: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 9,
    paddingVertical: 8,
  },
  labelIcon: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: palette.orange,
  },
  labelIconText: {
    color: palette.brandNavy,
    fontSize: 16,
    fontWeight: '800',
  },
  artLabelTitle: {
    color: '#F6F9FF',
    fontSize: 11,
    fontWeight: '600',
  },
  artLabelCaption: {
    marginTop: 4,
    color: '#A9BFDB',
    fontSize: 9,
  },
  route: {
    position: 'absolute',
    top: 131,
    left: 60,
    width: 220,
    height: 54,
    borderTopWidth: 1,
    borderColor: 'rgba(159, 211, 255, 0.7)',
    borderStyle: 'dashed',
    borderRadius: 55,
    transform: [{ rotate: '-15deg' }],
  },
  routeStart: {
    position: 'absolute',
    top: -4,
    left: 8,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: palette.inkOnDark,
  },
  routeEnd: {
    position: 'absolute',
    top: -4,
    right: 8,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: palette.orange,
  },
  city: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    left: 0,
    height: 135,
  },
  building: {
    position: 'absolute',
    bottom: 31,
    borderTopWidth: 1,
    borderRightWidth: 1,
    borderLeftWidth: 1,
    borderColor: 'rgba(185, 218, 250, 0.2)',
    backgroundColor: 'rgba(126, 171, 219, 0.11)',
  },
  buildingOne: {
    left: -12,
    width: '20%',
    height: 64,
  },
  buildingTwo: {
    left: '18%',
    width: '18%',
    height: 89,
    borderTopLeftRadius: 15,
    borderTopRightRadius: 15,
  },
  buildingThree: {
    right: '16%',
    width: '19%',
    height: 70,
  },
  buildingFour: {
    right: -11,
    width: '22%',
    height: 101,
    borderTopLeftRadius: 15,
    borderTopRightRadius: 15,
  },
  street: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    left: 0,
    height: 32,
    borderTopWidth: 1,
    borderTopColor: 'rgba(183, 219, 255, 0.2)',
    backgroundColor: 'rgba(3, 13, 28, 0.5)',
  },
  van: {
    position: 'absolute',
    right: '20%',
    bottom: 46,
    width: 166,
    height: 61,
    flexDirection: 'row',
  },
  vanCargo: {
    position: 'relative',
    width: 109,
    height: 49,
    marginTop: 3,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.8)',
    borderTopLeftRadius: 10,
    backgroundColor: '#E8F0F7',
  },
  vanBadge: {
    position: 'absolute',
    top: 9,
    left: 13,
    width: 25,
    height: 25,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
    backgroundColor: palette.brandNavy,
  },
  vanBadgeText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  vanStripe: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    left: 0,
    height: 4,
    backgroundColor: palette.orange,
  },
  vanCab: {
    width: 50,
    height: 42,
    marginTop: 9,
    borderTopRightRadius: 10,
    backgroundColor: '#D5E3F0',
  },
  vanWindow: {
    width: 19,
    height: 15,
    marginTop: 6,
    marginLeft: 21,
    borderTopRightRadius: 5,
    backgroundColor: '#21476D',
  },
  wheel: {
    position: 'absolute',
    bottom: 0,
    width: 20,
    height: 20,
    borderWidth: 4,
    borderColor: palette.navy,
    borderRadius: 10,
    backgroundColor: palette.mutedOnDark,
  },
  wheelOne: {
    left: 22,
  },
  wheelTwo: {
    right: 17,
  },
  artNote: {
    position: 'absolute',
    bottom: 13,
    left: 11,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(225, 239, 255, 0.21)',
    borderRadius: 12,
  },
  artNoteBlur: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  noteIcon: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: 'rgba(119, 181, 240, 0.18)',
  },
  noteNumber: {
    color: '#D7ECFF',
    fontSize: 9,
    fontWeight: '700',
  },
  noteCaption: {
    color: '#A9BFDB',
    fontSize: 8,
    letterSpacing: 1,
  },
  noteTitle: {
    marginTop: 4,
    color: '#F6F9FF',
    fontSize: 9,
    fontWeight: '600',
  },
  artFoot: {
    position: 'absolute',
    right: 12,
    bottom: 19,
    color: 'rgba(199, 222, 249, 0.7)',
    fontSize: 7,
    letterSpacing: 1.2,
  },
  trackingCard: {
    marginTop: 29,
    padding: 20,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(218, 234, 255, 0.18)',
    borderRadius: 20,
    backgroundColor: 'rgba(183, 216, 251, 0.09)',
  },
  sectionEyebrow: {
    color: '#88A6CC',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.5,
  },
  sectionTitle: {
    marginTop: 10,
    color: '#F5F8FF',
    fontSize: 26,
    fontWeight: '600',
    letterSpacing: -1,
    lineHeight: 31,
  },
  cardDescription: {
    marginTop: 8,
    color: '#A6BAD5',
    fontSize: 12,
    lineHeight: 19,
  },
  inputLabel: {
    marginTop: 19,
    marginBottom: 8,
    color: '#B7C9E2',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.3,
  },
  input: {
    minHeight: 47,
    paddingHorizontal: 13,
    borderWidth: 1,
    borderColor: 'rgba(217, 234, 255, 0.2)',
    borderRadius: 11,
    color: '#F4F8FF',
    backgroundColor: 'rgba(2, 14, 33, 0.3)',
    fontSize: 13,
  },
  trackButton: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    marginTop: 9,
    borderRadius: 11,
    backgroundColor: palette.orange,
  },
  trackButtonText: {
    color: palette.navy,
    fontSize: 12,
    fontWeight: '700',
  },
  statusText: {
    marginTop: 9,
    color: '#91A8C7',
    fontSize: 10,
    lineHeight: 15,
  },
  section: {
    paddingTop: 54,
  },
  sectionDescription: {
    marginTop: 11,
    marginBottom: 19,
    color: '#A6BAD5',
    fontSize: 12,
    lineHeight: 20,
  },
  serviceCard: {
    marginBottom: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(218, 234, 255, 0.16)',
    borderRadius: 17,
  },
  serviceBlur: {
    minHeight: 189,
    padding: 18,
  },
  serviceTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  serviceLabel: {
    color: '#9DB4D2',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  serviceNumber: {
    color: '#7188A7',
    fontSize: 10,
  },
  serviceAccent: {
    width: 29,
    height: 3,
    marginTop: 23,
    borderRadius: 2,
    backgroundColor: palette.orange,
  },
  serviceTitle: {
    marginTop: 13,
    color: '#F5F8FF',
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.5,
  },
  serviceDescription: {
    maxWidth: 370,
    marginTop: 7,
    color: '#A6BAD5',
    fontSize: 11,
    lineHeight: 18,
  },
  processCard: {
    marginTop: 40,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(222, 237, 255, 0.14)',
    borderRadius: 20,
    backgroundColor: 'rgba(158, 197, 239, 0.04)',
  },
  step: {
    flexDirection: 'row',
    gap: 15,
    marginTop: 20,
    paddingTop: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(194, 220, 250, 0.22)',
  },
  stepNumber: {
    paddingTop: 2,
    color: palette.orange,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
  },
  stepCopy: {
    flex: 1,
  },
  stepTitle: {
    color: '#EFF5FF',
    fontSize: 13,
    fontWeight: '600',
  },
  stepText: {
    marginTop: 6,
    color: '#A6BAD5',
    fontSize: 11,
    lineHeight: 17,
  },
  lastStep: {
    marginBottom: 2,
  },
  footer: {
    marginTop: 42,
    paddingTop: 19,
    paddingBottom: 5,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(222, 237, 255, 0.14)',
  },
  brandLogo: {
    height: 48,
    width: 72,
    resizeMode: 'contain',
  },
  footerLogoWrap: {
    alignSelf: 'flex-start',
    backgroundColor: palette.white,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    marginBottom: 12,
  },
  footerLogo: {
    height: 32,
    width: 48,
    resizeMode: 'contain',
  },
  footerText: {
    marginTop: 12,
    color: palette.mutedOnDark,
    fontSize: 10,
  },
});

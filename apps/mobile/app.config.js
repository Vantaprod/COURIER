const app = require('./app.json').expo;

module.exports = {
  ...app,
  plugins: [
    ...(app.plugins || []),
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'COURIER uses your location while you manage deliveries or enable rider availability.',
        locationAlwaysAndWhenInUsePermission:
          'COURIER shares your location with authorized customers and dispatch only during an active delivery or enabled availability.',
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    ['expo-sqlite', { useSQLCipher: true }],
    [
      'expo-image-picker',
      {
        cameraPermission: 'COURIER uses the camera to capture proof of delivery.',
        photosPermission: 'COURIER can select a photo when uploading proof of delivery.',
        microphonePermission: false,
      },
    ],
    'expo-secure-store',
    [
      'react-native-maps',
      {
        androidGoogleMapsApiKey: process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY || '',
        iosGoogleMapsApiKey: process.env.EXPO_PUBLIC_GOOGLE_MAPS_IOS_KEY || '',
      },
    ],
  ],
  ios: {
    ...app.ios,
    infoPlist: {
      ...app.ios?.infoPlist,
      UIBackgroundModes: ['location'],
    },
  },
  android: {
    ...app.android,
    permissions: [
      ...(app.android?.permissions || []),
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
      'android.permission.CAMERA',
    ],
  },
};

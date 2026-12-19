// Runs before each test file. api.ts captures EXPO_PUBLIC_API_URL at module load,
// so this must be set before any test module is imported.
process.env.EXPO_PUBLIC_API_URL = 'http://api.test';

import { describe, expect, it } from 'vitest';
import {
  bytesToBase64,
  decodePolyline,
  readableDistance,
  readableDuration,
} from '../src/lib/helpers';

describe('decodePolyline', () => {
  it('decodes the canonical Google polyline example', () => {
    const points = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(points).toHaveLength(3);
    expect(points[0].latitude).toBeCloseTo(38.5, 5);
    expect(points[0].longitude).toBeCloseTo(-120.2, 5);
    expect(points[1].latitude).toBeCloseTo(40.7, 5);
    expect(points[1].longitude).toBeCloseTo(-120.95, 5);
    expect(points[2].latitude).toBeCloseTo(43.252, 5);
    expect(points[2].longitude).toBeCloseTo(-126.453, 5);
  });

  it('returns an empty array for an empty string', () => {
    expect(decodePolyline('')).toEqual([]);
  });

  it('decodes the origin point from two question marks', () => {
    expect(decodePolyline('??')).toEqual([{ latitude: 0, longitude: 0 }]);
  });
});

describe('bytesToBase64', () => {
  it('encodes an empty array to an empty string', () => {
    expect(bytesToBase64(new Uint8Array([]))).toBe('');
  });

  it('encodes ASCII "Hello" with one pad character', () => {
    expect(bytesToBase64(new Uint8Array([72, 101, 108, 108, 111]))).toBe('SGVsbG8=');
  });

  it('encodes three bytes without padding', () => {
    expect(bytesToBase64(new Uint8Array([1, 2, 3]))).toBe('AQID');
  });

  it('encodes a single high byte with two pad characters', () => {
    expect(bytesToBase64(new Uint8Array([0xff]))).toBe('/w==');
  });

  it('encodes two high bytes with one pad character', () => {
    expect(bytesToBase64(new Uint8Array([0xff, 0x00]))).toBe('/wA=');
  });
});

describe('readableDistance', () => {
  it('renders distances below 1000 m as rounded meters', () => {
    expect(readableDistance(0)).toBe('0 m');
    expect(readableDistance(500)).toBe('500 m');
    expect(readableDistance(999)).toBe('999 m');
  });

  it('renders distances at or above 1000 m as kilometres with one decimal', () => {
    expect(readableDistance(1000)).toBe('1.0 km');
    expect(readableDistance(1500)).toBe('1.5 km');
    expect(readableDistance(1234.56)).toBe('1.2 km');
  });
});

describe('readableDuration', () => {
  it('rounds short durations up to a minimum of one minute', () => {
    expect(readableDuration(0)).toBe('1 min');
    expect(readableDuration(30)).toBe('1 min');
    expect(readableDuration(60)).toBe('1 min');
  });

  it('renders minutes below an hour', () => {
    expect(readableDuration(90)).toBe('2 min');
    expect(readableDuration(1800)).toBe('30 min');
  });

  it('renders durations of an hour or more', () => {
    expect(readableDuration(3599)).toBe('1 hr 0 min');
    expect(readableDuration(3600)).toBe('1 hr 0 min');
    expect(readableDuration(5400)).toBe('1 hr 30 min');
    expect(readableDuration(7200)).toBe('2 hr 0 min');
  });
});

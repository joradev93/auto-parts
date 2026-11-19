// VIN rules: finding a VIN in text, check digit, region, model year, maker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDigitRequired, checkDigitValid, displayMake, findVin, modelYear, patternKey, vinRegion } from '../src/vin/vin.ts';
import { makeFromWmi } from '../src/vin/wmi.ts';

// JTMBFREV1HJ123456: Toyota RAV4 shape, valid check digit (1).
const RAV4 = 'JTMBFREV1HJ123456';

test('findVin takes the first VIN token and returns the rest', () => {
  assert.deepEqual(findVin(`${RAV4} kalodka`), { vin: RAV4, rest: 'kalodka' });
  assert.deepEqual(findVin('vin: jtmbfrev1hj123456, araji'), { vin: RAV4, rest: 'vin: araji' });
  assert.deepEqual(findVin('JTMB-FREV1-HJ123456'), { vin: RAV4, rest: '' });
  assert.equal(findVin('JTMBFREV1HJ12345'), null); // 16
  assert.equal(findVin('JTMBFREV1HJ1234567'), null); // 18
  assert.equal(findVin('JTMBFREVOHJ123456'), null); // contains O
  assert.equal(findVin('12345678901234567'), null); // no letter
  assert.equal(findVin('ABCDEFGHJKLMNPRST'), null); // no digit
  assert.equal(findVin('toyota rav4 2017 kalodka'), null);
});

test('check digit', () => {
  assert.equal(checkDigitValid('1M8GDM9AXKP042788'), true); // Wikipedia example
  assert.equal(checkDigitValid('1M8GDM9A1KP042788'), false);
  assert.equal(checkDigitValid(RAV4), true);
  assert.equal(checkDigitValid('WVWZZZAUZHW000001'), false);
  assert.equal(checkDigitRequired('LGXCE4CB1R2065480'), true);
  assert.equal(checkDigitRequired('4T1BF1FK0CU123456'), true);
  assert.equal(checkDigitRequired(RAV4), false);
  assert.equal(checkDigitRequired('WVWZZZAUZHW000001'), false);
});

test('pattern drops the check digit and the serial', () => {
  assert.equal(patternKey(RAV4), 'JTMBFREVHJ');
});

test('region by the first character', () => {
  assert.equal(vinRegion('4T1BF1FK0CU123456'), 'north_america');
  assert.equal(vinRegion(RAV4), 'japan');
  assert.equal(vinRegion('KNAGM4AD5D5000001'), 'korea');
  assert.equal(vinRegion('LGXCE4CB1R2065480'), 'china');
  assert.equal(vinRegion('HLX00000000000001'), 'china');
  assert.equal(vinRegion('WVWZZZAUZHW000001'), 'europe');
  assert.equal(vinRegion('9BWZZZ377VT004251'), 'other');
});

test('model year', () => {
  const now = new Date('2026-11-19T00:00:00Z');
  assert.equal(modelYear(RAV4, now), 2017); // Japan, valid check digit -> NA table
  assert.equal(modelYear('1M8GDM9AXKP042788', now), 1989); // digit at position 7
  assert.equal(modelYear('LGXCE4CB1R2065480', now), 2024); // China
  assert.equal(modelYear('WVWZZZAUZHW000001', now), 2017); // VW Group, no check digit
  assert.equal(modelYear('WBA00000000000001', now), null); // BMW EU, position 10 = 0
  assert.equal(modelYear('WBAXXXXXXHX000001', now), null); // not VW Group, no valid check digit
  assert.equal(modelYear('LGXCE4CB1X2065480', now), null); // X = 2029 > now + 1
});

test('WMI and display make', () => {
  assert.equal(makeFromWmi(RAV4), 'TOYOTA');
  assert.equal(makeFromWmi('4T1BF1FK0CU123456'), 'TOYOTA');
  assert.equal(makeFromWmi('2T2BZMCA5KC123456'), 'LEXUS');
  assert.equal(makeFromWmi('LGXCE4CB1R2065480'), 'BYD');
  assert.equal(makeFromWmi('LRW3E7EK1PC000001'), 'TESLA');
  assert.equal(makeFromWmi('L6T00000000000000'), null);
  assert.equal(makeFromWmi('QQQ00000000000000'), null);
  assert.equal(makeFromWmi('2C3CDXCT5HH000001'), null); // Chrysler and Dodge share 2C3
  assert.equal(displayMake('TOYOTA'), 'Toyota');
  assert.equal(displayMake('MERCEDES-BENZ'), 'Mercedes-Benz');
  assert.equal(displayMake('LAND ROVER'), 'Land Rover');
  assert.equal(displayMake('BYD'), 'BYD');
  assert.equal(displayMake('BMW'), 'BMW');
  assert.equal(displayMake('KIA'), 'Kia');
});

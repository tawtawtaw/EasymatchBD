import {
  isEmailRegistrationCountryAllowed,
  requestCountryCode,
} from './request-country';

describe('request-country', () => {
  it('reads Cloudflare country header', () => {
    expect(
      requestCountryCode({
        headers: { 'cf-ipcountry': 'bd' },
      } as never),
    ).toBe('BD');
  });

  it('rejects BD email registration', () => {
    expect(
      isEmailRegistrationCountryAllowed({
        headers: { 'cf-ipcountry': 'BD' },
      } as never),
    ).toBe(false);
  });

  it('allows non-BD email registration', () => {
    expect(
      isEmailRegistrationCountryAllowed({
        headers: { 'cf-ipcountry': 'AE' },
      } as never),
    ).toBe(true);
  });

  it('fails closed when country is unknown', () => {
    expect(
      isEmailRegistrationCountryAllowed({ headers: {} } as never),
    ).toBe(false);
    expect(isEmailRegistrationCountryAllowed(undefined)).toBe(false);
  });

  it('allows unknown country only when opted in', () => {
    expect(
      isEmailRegistrationCountryAllowed(
        { headers: {} } as never,
        { allowUnknownCountry: true },
      ),
    ).toBe(true);
  });
});

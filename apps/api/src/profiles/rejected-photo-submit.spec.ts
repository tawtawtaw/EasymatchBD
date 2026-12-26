import { rejectedPhotoBlocksVerificationSubmit } from '@easymatch/shared';

describe('rejectedPhotoBlocksVerificationSubmit', () => {
  it('lets a verified profile submit while optional gallery photos stay declined', () => {
    expect(
      rejectedPhotoBlocksVerificationSubmit([
        { type: 'primary', status: 'approved' },
        { type: 'gallery', status: 'rejected' },
        { type: 'gallery', status: 'rejected' },
      ]),
    ).toBe(false);
  });

  it('still blocks submit when the only passport photo was declined', () => {
    expect(
      rejectedPhotoBlocksVerificationSubmit([
        { type: 'primary', status: 'rejected' },
        { type: 'gallery', status: 'rejected' },
      ]),
    ).toBe(true);
  });

  it('does not block a declined passport photo when a replacement is pending', () => {
    expect(
      rejectedPhotoBlocksVerificationSubmit([
        { type: 'primary', status: 'rejected' },
        { type: 'primary', status: 'pending' },
      ]),
    ).toBe(false);
  });
});

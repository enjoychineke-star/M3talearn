/**
 * Every e-mail the platform sends, as plain text. Templates take only the values they need and nothing is
 * interpolated into markup, so there is nothing to inject into. Names are stripped of line breaks.
 */
const oneLine = (s: string): string => s.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80);

export interface Rendered {
  readonly subject: string;
  readonly text: string;
}

export const templates = {
  passwordReset(data: { name: string; resetUrl: string; minutes: number }): Rendered {
    return {
      subject: 'Reset your M3taLearn password',
      text: [
        `Hi ${oneLine(data.name)},`,
        '',
        'Someone asked to reset the password on your M3taLearn account. If that was you, open this link:',
        '',
        data.resetUrl,
        '',
        `The link works once and expires in ${data.minutes} minutes. If you did not ask for this, ignore this e-mail: your password has not changed.`,
        '',
        'The M3taLearn team',
      ].join('\n'),
    };
  },

  passwordChanged(data: { name: string }): Rendered {
    return {
      subject: 'Your M3taLearn password was changed',
      text: [
        `Hi ${oneLine(data.name)},`,
        '',
        'The password on your M3taLearn account was just changed, and you were signed out everywhere.',
        'If this was not you, reset your password straight away and contact support.',
        '',
        'The M3taLearn team',
      ].join('\n'),
    };
  },

  twoFactorChanged(data: { name: string; enabled: boolean }): Rendered {
    return {
      subject: data.enabled ? 'Two-factor sign-in is now on' : 'Two-factor sign-in was turned off',
      text: [
        `Hi ${oneLine(data.name)},`,
        '',
        data.enabled ? 'Two-factor sign-in is now on for your M3taLearn account.' : 'Two-factor sign-in was turned off for your M3taLearn account.',
        'If this was not you, reset your password and contact support.',
        '',
        'The M3taLearn team',
      ].join('\n'),
    };
  },
};

/**
 * Every e-mail the platform sends, as plain text. Templates take only the values they need and nothing is
 * interpolated into markup, so there is nothing to inject into. Names are stripped of line breaks.
 */
const oneLine = (s: string): string => s.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80);

/** A date as people in Lagos see it. */
const day = (d: Date): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' }).format(d);

/** The time as people in Lagos see it. */
const moment = (d: Date): string => `${day(d)}, ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }).format(d)} (Nigerian time)`;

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

  emailCode(data: { name: string; code: string; minutes: number }): Rendered {
    return {
      subject: `${data.code} is your M3taLearn code`,
      text: [
        `Hi ${oneLine(data.name)},`,
        '',
        'Welcome to M3taLearn. Type this code on the page to confirm your e-mail address:',
        '',
        data.code,
        '',
        `It works for ${data.minutes} minutes. Never give it to anyone: we will not ask you for it.`,
        'If you did not sign up, you can ignore this e-mail.',
        '',
        'The M3taLearn team',
      ].join('\n'),
    };
  },

  /** Sent once, when a new student has confirmed the address. */
  welcome(data: { name: string; link: string }): Rendered {
    return {
      subject: 'Welcome to M3taLearn',
      text: [
        `Hi ${oneLine(data.name)},`,
        '',
        'Your e-mail address is confirmed and your account is ready.',
        '',
        'A good way to start: take a short quiz in a subject you find hard. M3taLearn then shows you what to work on next.',
        '',
        data.link,
        '',
        'The M3taLearn team',
      ].join('\n'),
    };
  },

  signedIn(data: { name: string; at: Date; device: string; resetLink: string }): Rendered {
    return {
      subject: 'New sign-in to your M3taLearn account',
      text: [
        `Hi ${oneLine(data.name)},`,
        '',
        'Someone just signed in to your M3taLearn account.',
        '',
        `When: ${moment(data.at)}`,
        `Device: ${data.device}`,
        '',
        'If this was you, there is nothing to do. If it was not, choose a new password now. That signs everyone else out:',
        '',
        data.resetLink,
        '',
        'The M3taLearn team',
      ].join('\n'),
    };
  },

  invitation(data: { name: string; link: string; days: number }): Rendered {
    return {
      subject: 'Your M3taLearn teacher account',
      text: [
        `Hi ${oneLine(data.name)},`,
        '',
        'A teacher account was made for you on M3taLearn. Open this link to choose your password:',
        '',
        data.link,
        '',
        `The link works once and expires in ${data.days} days. After that, use "Forgot password?" on the sign-in page to get a new one.`,
        'If you were not expecting this, you can ignore this e-mail.',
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

  paymentReceived(data: { name: string; amount: string; reference: string; from: Date; until: Date; students: number | null }): Rendered {
    return {
      subject: 'We received your M3taLearn payment',
      text: [
        `Hi ${oneLine(data.name)},`,
        '',
        `Thank you. We received ${data.amount}.`,
        '',
        data.students === null ? 'Plan: Student' : `Plan: School, ${data.students} ${data.students === 1 ? 'student' : 'students'}`,
        `From ${day(data.from)} until ${day(data.until)}`,
        `Reference: ${data.reference}`,
        '',
        'You will not be charged again by itself. We will write to you before it ends.',
        '',
        'The M3taLearn team',
      ].join('\n'),
    };
  },

  planEnding(data: { name: string; ends: Date; link: string }): Rendered {
    return {
      subject: 'Your M3taLearn plan ends soon',
      text: [
        `Hi ${oneLine(data.name)},`,
        '',
        `Your plan ends on ${day(data.ends)}. To carry on without a break, pay for another month here:`,
        '',
        data.link,
        '',
        'If you pay early, the new month starts when this one ends. Notes, flashcards and results stay yours either way.',
        '',
        'The M3taLearn team',
      ].join('\n'),
    };
  },

  safetyAlert(data: { name: string; link: string }): Rendered {
    return {
      subject: 'Urgent: check M3taLearn for a safety report',
      text: [
        `Hi ${oneLine(data.name)},`,
        '',
        'Something written in the community, or an answer from the AI tutor, was reported as unsafe. A student may be in danger. Please look at it now:',
        '',
        data.link,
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

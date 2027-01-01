interface PreSignUpEvent {
  triggerSource: string;
  request: {
    userAttributes?: Record<string, string>;
    validationData?: Record<string, string>;
    clientMetadata?: Record<string, string>;
  };
  response: {
    autoConfirmUser: boolean;
    autoVerifyPhone: boolean;
    autoVerifyEmail: boolean;
  };
}

export const handler = async (event: PreSignUpEvent) => {
  // Only enforce Turnstile on public self-signups, never on admin-created volunteers.
  if (event.triggerSource !== 'PreSignUp_SignUp') {
    return event;
  }

  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    return event;
  }

  const token =
    event.request.validationData?.turnstileToken?.trim() ||
    event.request.clientMetadata?.turnstileToken?.trim() ||
    '';

  if (!token) {
    throw new Error('Please complete the verification check before signing up.');
  }

  const body = new URLSearchParams({
    secret,
    response: token,
  });

  const res = await fetch(
    'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    }
  );

  const outcome = (await res.json().catch(() => ({}))) as {
    success?: boolean;
  };

  if (!outcome.success) {
    throw new Error('Verification check failed. Please refresh and try again.');
  }

  return event;
};

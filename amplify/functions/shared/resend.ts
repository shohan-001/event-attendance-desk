export interface SendEmailInput {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
}

export interface SendEmailResult {
  sent: boolean;
  id?: string;
  error?: string;
}

export async function sendResendEmail(
  input: SendEmailInput
): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { sent: false, error: 'RESEND_API_KEY is not configured.' };
  }

  const from =
    process.env.RESEND_FROM_EMAIL?.trim() ||
    'DeskPass <noreply@mail.isharaka.tech>';

  const toList = Array.isArray(input.to) ? input.to : [input.to];

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: toList,
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      error?: string;
    };

    if (!res.ok) {
      return {
        sent: false,
        error: data.message || data.error || `Resend HTTP ${res.status}`,
      };
    }

    return { sent: true, id: data.id };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Failed to reach Resend API',
    };
  }
}

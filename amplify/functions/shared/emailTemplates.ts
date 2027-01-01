function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderParagraphs(body: string): string {
  const blocks = body
    .trim()
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  return blocks
    .map(
      (block) =>
        `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">${escapeHtml(block).replace(/\n/g, '<br />')}</p>`
    )
    .join('');
}

function wrapEmailShell(params: {
  preheader: string;
  tag: string;
  heading: string;
  contentHtml: string;
  appUrl: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote: string;
}): string {
  const logoUrl = `${params.appUrl.replace(/\/+$/, '')}/deskpass-logo.jpg`;
  const ctaBlock =
    params.ctaLabel && params.ctaUrl
      ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0 8px 0;">
          <tr>
            <td style="border-radius:8px;background:#15803d;">
              <a href="${escapeHtml(params.ctaUrl)}" target="_blank" style="display:inline-block;padding:12px 22px;font-family:'IBM Plex Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">
                ${escapeHtml(params.ctaLabel)}
              </a>
            </td>
          </tr>
        </table>`
      : '';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(params.heading)}</title>
  </head>
  <body style="margin:0;padding:0;background:#f5f7fa;font-family:'IBM Plex Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;-webkit-font-smoothing:antialiased;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(params.preheader)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f5f7fa;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid #e5e7eb;border-radius:14px;overflow:hidden;">
            <!-- Header -->
            <tr>
              <td style="background:#0b0d14;padding:20px 28px;border-bottom:1px solid #1f2430;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td style="vertical-align:middle;">
                      <img src="${escapeHtml(logoUrl)}" width="28" height="28" alt="DeskPass" style="display:inline-block;width:28px;height:28px;border-radius:7px;vertical-align:middle;margin-right:10px;border:1px solid #262b38;" />
                      <span style="font-size:16px;font-weight:600;color:#eef0f5;letter-spacing:-0.01em;vertical-align:middle;">DeskPass</span>
                    </td>
                    <td align="right" style="vertical-align:middle;font-size:12px;color:#8e97ab;">
                      ${escapeHtml(params.tag)}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <!-- Body -->
            <tr>
              <td style="padding:28px;">
                <h1 style="margin:0 0 16px 0;font-size:21px;line-height:1.3;font-weight:600;color:#111827;">
                  ${escapeHtml(params.heading)}
                </h1>
                ${params.contentHtml}
                ${ctaBlock}
              </td>
            </tr>
            <!-- Footer -->
            <tr>
              <td style="padding:18px 28px;background:#f9fafb;border-top:1px solid #e5e7eb;font-size:12px;line-height:1.5;color:#5c6577;">
                ${escapeHtml(params.footerNote)}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function renderWelcomeEmail(params: {
  organizerName: string;
  clubName: string;
  appUrl: string;
  maxEvents: number;
  maxAttendees: number;
  maxVolunteers: number;
}): { subject: string; html: string; text: string } {
  const safeName = escapeHtml(params.organizerName || 'there');
  const safeClub = escapeHtml(params.clubName || 'your organization');

  const contentHtml = `
    <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
      Hi ${safeName}, your DeskPass workspace for <strong>${safeClub}</strong> is ready.
    </p>
    <p style="margin:0 0 18px 0;font-size:15px;line-height:1.6;color:#374151;">
      You can now create events, import any Google Forms CSV/XLSX sheet, invite volunteers by QR code, and check students in live from multiple phones.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f5f7fa;border:1px solid #e5e7eb;border-radius:10px;margin:0 0 18px 0;">
      <tr>
        <td style="padding:14px 16px;">
          <div style="font-size:12px;font-weight:600;color:#5c6577;margin-bottom:8px;">Free workspace limits</div>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:13px;color:#111827;">
            <tr>
              <td style="padding:3px 0;color:#4b5565;">Active events</td>
              <td align="right" style="padding:3px 0;font-family:'JetBrains Mono',Consolas,monospace;font-weight:600;">${params.maxEvents}</td>
            </tr>
            <tr>
              <td style="padding:3px 0;color:#4b5565;">Attendees per event</td>
              <td align="right" style="padding:3px 0;font-family:'JetBrains Mono',Consolas,monospace;font-weight:600;">${params.maxAttendees}</td>
            </tr>
            <tr>
              <td style="padding:3px 0;color:#4b5565;">Volunteer &amp; admin accounts</td>
              <td align="right" style="padding:3px 0;font-family:'JetBrains Mono',Consolas,monospace;font-weight:600;">${params.maxVolunteers}</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#5c6577;">
      Need higher limits for a large campus event? Reply to this email and we can raise your quota.
    </p>
  `;

  const subject = `Welcome to DeskPass — ${params.clubName || 'Your workspace'} is ready`;
  const html = wrapEmailShell({
    preheader: `Your DeskPass workspace for ${params.clubName} is ready.`,
    tag: 'Workspace ready',
    heading: 'Your DeskPass workspace is ready',
    contentHtml,
    appUrl: params.appUrl,
    ctaLabel: 'Open DeskPass',
    ctaUrl: params.appUrl,
    footerNote: `Sent by DeskPass (${params.appUrl}). Your organization data is isolated to your workspace.`,
  });

  const text = [
    `Hi ${params.organizerName || 'there'},`,
    '',
    `Your DeskPass workspace for ${params.clubName || 'your organization'} is ready.`,
    `Open DeskPass: ${params.appUrl}`,
    '',
    `Free workspace limits: ${params.maxEvents} active events, ${params.maxAttendees} attendees/event, ${params.maxVolunteers} accounts.`,
  ].join('\n');

  return { subject, html, text };
}

export function renderBroadcastEmail(params: {
  subject: string;
  heading: string;
  body: string;
  ctaLabel?: string;
  ctaUrl?: string;
  appUrl: string;
}): { subject: string; html: string; text: string } {
  const html = wrapEmailShell({
    preheader: params.body.trim().slice(0, 110),
    tag: 'Product update',
    heading: params.heading,
    contentHtml: renderParagraphs(params.body),
    appUrl: params.appUrl,
    ctaLabel: params.ctaLabel?.trim() || undefined,
    ctaUrl: params.ctaUrl?.trim() || undefined,
    footerNote: `You are receiving this update as a DeskPass workspace organizer (${params.appUrl}).`,
  });

  const textParts = [params.heading, '', params.body.trim()];
  if (params.ctaLabel && params.ctaUrl) {
    textParts.push('', `${params.ctaLabel}: ${params.ctaUrl}`);
  }
  textParts.push('', `DeskPass — ${params.appUrl}`);

  return {
    subject: params.subject.trim(),
    html,
    text: textParts.join('\n'),
  };
}

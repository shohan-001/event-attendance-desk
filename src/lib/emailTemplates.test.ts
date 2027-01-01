import { describe, expect, it } from 'vitest';
import {
  renderBroadcastEmail,
  renderWelcomeEmail,
} from '../../amplify/functions/shared/emailTemplates';

describe('DeskPass email templates', () => {
  it('renders Welcome email with club name, quota table, and escaped HTML', () => {
    const out = renderWelcomeEmail({
      organizerName: 'Asha <script>',
      clubName: 'Robotics & AI Club',
      appUrl: 'https://events.isharaka.tech',
      maxEvents: 3,
      maxAttendees: 500,
      maxVolunteers: 10,
    });

    expect(out.subject).toContain('DeskPass');
    expect(out.subject).toContain('Robotics & AI Club');
    expect(out.html).toContain('Robotics &amp; AI Club');
    expect(out.html).not.toContain('<script>');
    expect(out.html).toContain('500');
    expect(out.html).toContain('https://events.isharaka.tech');
    expect(out.text).toContain('3 active events');
  });

  it('renders Broadcast email with escaped paragraphs and optional CTA', () => {
    const out = renderBroadcastEmail({
      subject: 'QR Scanning is live',
      heading: 'Scan student IDs from any phone',
      body: 'First paragraph.\n\nSecond paragraph with <b>tags</b>.',
      ctaLabel: 'Try DeskPass',
      ctaUrl: 'https://events.isharaka.tech',
      appUrl: 'https://events.isharaka.tech',
    });

    expect(out.html).toContain('Scan student IDs from any phone');
    expect(out.html).toContain('First paragraph.');
    expect(out.html).toContain('&lt;b&gt;tags&lt;/b&gt;');
    expect(out.html).toContain('Try DeskPass');
  });
});

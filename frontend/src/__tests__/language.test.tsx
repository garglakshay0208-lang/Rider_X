import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LanguageProvider, useLanguage } from '../context/LanguageContext';
import { LanguageToggle } from '../components/LanguageToggle';

const Probe: React.FC = () => {
  const { lang, t } = useLanguage();
  return (
    <div>
      <LanguageToggle />
      <span>{lang}</span>
      <span>{t('Home', 'होम')}</span>
    </div>
  );
};

describe('Rider X Global Language Toggle', () => {
  it('renders English and Hindi options cleanly side-by-side inside LanguageProvider', () => {
    const html = renderToStaticMarkup(
      <LanguageProvider>
        <Probe />
      </LanguageProvider>,
    );
    expect(html).toContain('English');
    expect(html).toContain('हिंदी');
    expect(html).toContain('Home');
  });

  it('supports compact labels (EN / हिंदी) for mobile & dashboard header bar', () => {
    const CompactProbe: React.FC = () => <LanguageToggle compact />;
    const html = renderToStaticMarkup(
      <LanguageProvider>
        <CompactProbe />
      </LanguageProvider>,
    );
    expect(html).toContain('EN');
    expect(html).toContain('हिंदी');
  });
});

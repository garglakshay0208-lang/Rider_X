import React from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../context/LanguageContext';

export const PublicFooter: React.FC = () => {
  const { t } = useLanguage();

  return (
    <footer className="border-t rx-surface mt-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-12">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
          <div className="space-y-2.5">
            <div className="text-lg font-bold font-display">
              Rider <span className="rx-accent-text">X</span>
            </div>
            <p className="text-xs opacity-70 leading-relaxed">
              {t(
                'Multi-route booking across Bikes, Rickshaws, E-Rickshaws, Autos, and 4 to 8 Seater Cars with clear Rupee fares before you ride.',
                'बाइक, रिक्शा, ई-रिक्शा, ऑटो और 4 से 8 सीटर कारों के लिए पहले से तय रुपये में किराया और 4 रास्तों की तुलना।',
              )}
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold opacity-60 mb-3">{t('Company', 'कंपनी')}</h3>
            <ul className="space-y-2 text-sm opacity-80">
              <li><Link to="/" className="hover:underline">{t('Home', 'होम')}</Link></li>
              <li><Link to="/about" className="hover:underline">{t('About Us', 'हमारे बारे में')}</Link></li>
              <li><Link to="/safety" className="hover:underline">{t('Safety', 'सुरक्षा')}</Link></li>
              <li><Link to="/contact" className="hover:underline">{t('Contact Us', 'संपर्क करें')}</Link></li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold opacity-60 mb-3">{t('Services', 'सेवाएँ')}</h3>
            <ul className="space-y-2 text-sm opacity-80">
              <li><Link to="/fleet" className="hover:underline">{t('Bike, Auto & E-Rickshaw', 'बाइक, ऑटो व ई-रिक्शा')}</Link></li>
              <li><Link to="/fleet" className="hover:underline">{t('4 to 8 Seater Cars', '4 से 8 सीटर कारें')}</Link></li>
              <li><Link to="/book" className="hover:underline">{t('Route Analyzer', 'रास्ता जांचें')}</Link></li>
              <li><Link to="/analytics" className="hover:underline">{t('Expense Analytics', 'खर्च हिसाब')}</Link></li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold opacity-60 mb-3">{t('Account & Support', 'खाता व सहायता')}</h3>
            <ul className="space-y-2 text-sm opacity-80">
              <li><Link to="/auth" className="hover:underline">{t('Customer Login / Sign Up', 'ग्राहक लॉगिन / नया खाता')}</Link></li>
              <li><Link to="/auth" className="hover:underline">{t('Captain (Driver) Portal', 'ड्राइवर पोर्टल')}</Link></li>
              <li><Link to="/dashboard" className="hover:underline">{t('Rider Dashboard', 'यात्री डैशबोर्ड')}</Link></li>
              <li className="text-xs opacity-65 pt-1">{t('Helpline', 'हेल्पलाइन')}: +91 1800-120-7433</li>
            </ul>
          </div>
        </div>

        <div
          className="mt-10 pt-6 border-t flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs opacity-60"
          style={{ borderColor: 'var(--rx-border-subtle)' }}
        >
          <span>
            © {new Date().getFullYear()} Rider X Mobility.{' '}
            {t('Your data stays saved only after you sign in.', 'साइन इन करने के बाद ही आपका डेटा सेव होता है।')}
          </span>
          <span>{t('Clear Rupee fares · Cash & UPI · 24/7 Helpline', 'साफ किराया · कैश व UPI · 24/7 हेल्पलाइन')}</span>
        </div>
      </div>
    </footer>
  );
};

import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';
import { useLanguage } from '../context/LanguageContext';

export const ServicesPage: React.FC = () => {
  const { t } = useLanguage();

  const coreModules = [
    {
      title: t('Four-road travel options', 'हर सफर के लिए 4 रास्ते'),
      desc: t(
        'Shows road distance, predicted travel duration, and traffic level across four routes so you can skip slow crossings.',
        'हर यात्रा के लिए 4 अलग सड़कों की दूरी, समय और भीड़भाड़ दिखाता है ताकि आप जाम से बच सकें।',
      ),
      to: '/book',
      cta: t('Preview routes', 'रास्ते देखें'),
    },
    {
      title: t('Nine clear vehicle tiers', '9 तरह की गाड़ियाँ'),
      desc: t(
        'Two-wheelers, cycle rickshaws, e-rickshaws, autos, hatchbacks, sedans, MPVs, SUVs, and 8-seater vans with exact base and per-km pricing.',
        'बाइक, रिक्शा, ई-रिक्शा, ऑटो से लेकर 4–8 सीटर कार और वैन — सबका किराया पहले से साफ दिखता है।',
      ),
      to: '/fleet',
      cta: t('View rates', 'किराया दर देखें'),
    },
    {
      title: t('PIN-gated safe boarding', '4-अंक कोड से सुरक्षित बोर्डिंग'),
      desc: t(
        'Generates a private 4-digit boarding PIN for each ride so your trip only starts after you confirm the right vehicle.',
        'हर सफर के लिए 4 अंकों का गुप्त नंबर बनता है; सही गाड़ी मिलने पर ही यात्रा शुरू होती है।',
      ),
      to: '/safety',
      cta: t('Read safety spec', 'सुरक्षा नियम पढ़ें'),
    },
    {
      title: t('Cash, UPI & persistent Wallet', 'कैश, UPI और सुरक्षित वॉलेट'),
      desc: t(
        'Pay directly in Cash, via UPI, or from your Rider X Wallet — starting cleanly at ₹0 with automatic refunds when eligible trips cancel.',
        'नकद, UPI या वॉलेट से भुगतान करें — नया खाता ₹0 से शुरू होता है और योग्य रद्दीकरण पर रिफंड सीधे वॉलेट में लौटता है।',
      ),
      to: '/wallet',
      cta: t('Open wallet hub', 'वॉलेट खोलें'),
    },
  ];

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <main className="flex-1 mx-auto max-w-7xl w-full px-4 sm:px-6 py-12 space-y-10">
        <div className="max-w-2xl space-y-3">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
            {t('What Rider X does on every trip.', 'Rider X हर सफर में आपकी क्या मदद करता है।')}
          </h1>
          <p className="text-sm sm:text-base opacity-80 leading-relaxed">
            {t(
              'Clear four-route comparison, upfront Rupee fares, verified captains, and persistent Wallet & Cash support.',
              '4 रास्तों की तुलना, पहले से पक्का रुपये किराया, जाँचे हुए ड्राइवर और कैश व वॉलेट की आसान सुविधा।',
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {coreModules.map((s) => (
            <div key={s.title} className="glass-card rounded-lg p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <h2 className="text-base font-bold">{s.title}</h2>
                <p className="text-xs opacity-75 leading-relaxed">{s.desc}</p>
              </div>
              <Link
                to={s.to}
                className="inline-flex items-center gap-1.5 text-xs font-bold rx-accent-text hover:underline"
              >
                {s.cta} <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          ))}
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};

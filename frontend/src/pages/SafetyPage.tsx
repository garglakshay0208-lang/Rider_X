import React from 'react';
import { Link } from 'react-router-dom';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';
import { useLanguage } from '../context/LanguageContext';

export const SafetyPage: React.FC = () => {
  const { t } = useLanguage();

  const checks = [
    {
      code: t('PIN Gate', 'पिन सुरक्षा'),
      title: t('4-digit code verified before trip start', 'सफर शुरू करने से पहले 4-अंक कोड जाँच'),
      desc: t(
        'A trip cannot start until the driver enters the exact 4-digit booking PIN shown only on your screen.',
        'जब तक ड्राइवर आपकी स्क्रीन पर दिखने वाला 4 अंकों का कोड नहीं डालता, तब तक यात्रा शुरू नहीं होती।',
      ),
    },
    {
      code: t('Driver KYC', 'ड्राइवर जाँच'),
      title: t('Driver documents reviewed & approved', 'लाइसेंस और गाड़ी के कागज़ जाँचे हुए'),
      desc: t(
        'Driving license, vehicle RC, and insurance numbers are stored and verified before a driver goes online.',
        'ड्राइवर के ऑनलाइन आने से पहले उनका लाइसेंस, आरसी और बीमा नंबर जांचा जाता है।',
      ),
    },
    {
      code: t('Live Map', 'लाइव मैप'),
      title: t('Real-time route progress on map', 'मैप पर हर पल यात्रा की स्थिति'),
      desc: t(
        'Watch live progress along your chosen road path along with driver details and arrival updates.',
        'चले हुए रास्ते और पहुँचने के समय की जानकारी सीधे मैप पर साफ दिखाई देती है।',
      ),
    },
    {
      code: t('2W Gear', 'हेलमेट व प्लेट'),
      title: t('Helmet & number plate shown upfront', 'हेलमेट और नंबर प्लेट पहले से दिखती है'),
      desc: t(
        'Bike bookings include helmet availability and vehicle number plate details before you sit.',
        'बाइक बुक करते समय हेलमेट सुविधा और गाड़ी का नंबर पहले ही स्क्रीन पर दिख जाता है।',
      ),
    },
    {
      code: t('Private', 'निजता सुरक्षा'),
      title: t('No data saved until you sign in', 'लॉगिन से पहले कोई डेटा सेव नहीं'),
      desc: t(
        'Checking prices on Home is private. Only authenticated bookings and account changes are stored.',
        'होम पेज पर किराया देखना बिल्कुल निजी है; सिर्फ लॉगिन के बाद की बुकिंग सेव होती है।',
      ),
    },
    {
      code: t('Support', 'हेल्पलाइन'),
      title: t('24/7 Helpline & issue tracking', '24 घंटे फोन हेल्पलाइन व शिकायत मदद'),
      desc: t(
        'Toll-free helpline +91 1800-120-7433 and logged-in support tickets tied directly to your account.',
        'टोल-फ्री नंबर +91 1800-120-7433 पर कभी भी बात करें या अपनी शिकायत दर्ज करें।',
      ),
    },
  ];

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <main className="flex-1 mx-auto max-w-7xl w-full px-4 sm:px-6 py-12 space-y-10">
        <section className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div className="max-w-2xl space-y-2">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
              {t('Safety controls active on every ride.', 'हर सफर में लागू सुरक्षा नियम।')}
            </h1>
            <p className="text-sm sm:text-base opacity-75 leading-relaxed">
              {t(
                'Every verification step is enforced on the server so rides, drivers, and payments stay protected.',
                'हर सुरक्षा नियम सीधे सर्वर से लागू होता है ताकि आपकी सवारी, ड्राइवर और पैसे सुरक्षित रहें।',
              )}
            </p>
          </div>
          <div className="glass-card rounded-lg px-5 py-3.5 shrink-0">
            <div className="text-xs opacity-65">{t('24/7 Safety Helpline', '24 घंटे सुरक्षा हेल्पलाइन')}</div>
            <div className="font-mono text-lg font-bold rx-accent-text mt-0.5">+91 1800-120-7433</div>
          </div>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {checks.map((c) => (
            <div key={c.code} className="glass-card rounded-lg p-5 space-y-2">
              <div className="font-mono text-xs rx-accent-text font-semibold">{c.code}</div>
              <h2 className="text-base font-bold">{c.title}</h2>
              <p className="text-xs opacity-75 leading-relaxed">{c.desc}</p>
            </div>
          ))}
        </section>

        <section className="glass-card rounded-lg p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold">
              {t('Need to report an issue or verify a trip?', 'किसी सफर की शिकायत करनी है या मदद चाहिए?')}
            </h3>
            <p className="text-xs opacity-75 mt-1">
              {t(
                'Sign in and submit a support ticket directly from the Contact page.',
                'साइन इन करें और संपर्क पेज से सीधे सहायता संदेश भेजें।',
              )}
            </p>
          </div>
          <Link to="/contact" className="rx-btn-primary rounded-md px-5 py-2.5 text-xs">
            {t('Open Contact Support', 'सहायता केंद्र खोलें')}
          </Link>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
};

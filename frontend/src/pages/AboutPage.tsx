import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';

interface AboutCopy {
  tag: string;
  headline: string;
  intro: string;
  benefitsHeading: string;
  benefitsSub: string;
  dailyBenefits: { tag: string; title: string; desc: string }[];
  stepsHeading: string;
  stepsSub: string;
  beginnerSteps: { step: string; title: string; desc: string; linkTo: string; linkText: string }[];
  buttonsHeading: string;
  buttonsSub: string;
  buttonGuide: { name: string; meaning: string }[];
  helpHeading: string;
  whoItHelps: { label: string; title: string; desc: string }[];
  faqHeading: string;
  quickAnswers: { q: string; a: string }[];
  ctaText: string;
}

const COPY_EN: AboutCopy = {
  tag: 'About Rider X — Plain & Simple Guide',
  headline: 'Easy travel for everyone: see the exact price first, avoid jammed roads, and ride safely.',
  intro:
    'Even if you have never booked a ride on a phone or computer before, Rider X is built for you. There are no confusing words and no hidden charges. You see the price in Rupees before you sit, pick the vehicle that suits your budget, and pay with Cash or PhonePe / GPay / Paytm / Wallet.',
  benefitsHeading: 'How Rider X helps people in everyday life',
  benefitsSub: 'Real-life ways this website saves your money, time, and worry every day.',
  dailyBenefits: [
    {
      tag: 'No Bargaining',
      title: 'Fixed, clear price before your trip starts',
      desc: 'You do not have to argue about money at the end of a trip. Before pressing Confirm, you see the starting charge, distance rate, and final total in Rupees.',
    },
    {
      tag: 'Less Waiting',
      title: 'Avoid stuck roads and heavy red signals',
      desc: 'Instead of sending everyone onto one crowded road, Rider X shows 4 road choices on the map and tells you which road will take less time right now.',
    },
    {
      tag: 'Right Size & Cost',
      title: 'Pick anything from a Bike to an 8-Seat Van',
      desc: 'Going alone to the market? Choose a low-cost Bike, Cycle Rickshaw, E-Rickshaw, or Auto. Taking family, elders, or heavy luggage to the station or hospital? Pick a 4 to 8 seat Car or Van.',
    },
    {
      tag: 'Family Safety',
      title: 'Driver cannot start without your 4-number secret PIN',
      desc: 'Before your ride starts, your phone shows a private 4-number code. Match the vehicle number plate first, sit safely inside, and only then tell that 4-number code to the driver.',
    },
    {
      tag: 'Cash Welcome',
      title: 'No UPI or bank card? Always pay in Cash',
      desc: 'You never need an online bank app to travel with Rider X. Just select Cash when booking, and hand the shown Rupees directly to the driver after reaching.',
    },
    {
      tag: 'Honest Ledger',
      title: 'Your Wallet balance stays safe if you sign out',
      desc: 'If you put money into your Rider X Wallet using UPI, that balance belongs to your account permanently. Even if you sign out, close the browser, or switch phones, your money stays right there.',
    },
  ],
  stepsHeading: 'How to book a ride on this website (step by step)',
  stepsSub: 'First time using a ride website? Just follow these 6 calm, easy steps.',
  beginnerSteps: [
    {
      step: 'Step 1',
      title: 'Open the Home page and enter two places',
      desc: 'On the Home page, type where you are standing ("Pickup") and where you want to go ("Destination"), or tap directly on the map. Checking prices is 100% free.',
      linkTo: '/',
      linkText: 'Try price & map checker',
    },
    {
      step: 'Step 2',
      title: 'Compare the 4 road lines and Rupee prices',
      desc: 'You will see 4 colored road lines on the map with minutes and Rupee prices. Pick the Bike, Auto, E-Rickshaw, or Car you prefer.',
      linkTo: '/fleet',
      linkText: 'See all 9 vehicles',
    },
    {
      step: 'Step 3',
      title: 'Create your account once (only 4 boxes)',
      desc: 'Tap "Sign In" at the top, choose "Create Account", and enter your Name, 10-digit Mobile Number, Email, and a Password. Your new Wallet starts safely at ₹0.',
      linkTo: '/auth',
      linkText: 'Open Sign In / Create Account',
    },
    {
      step: 'Step 4',
      title: 'Tap Book Ride and choose Cash or Wallet',
      desc: 'After signing in, open "Book Ride". Choose your pickup spot, destination, road choice, and pick "Cash", "UPI", or "Rider X Wallet", then tap Confirm Booking.',
      linkTo: '/book',
      linkText: 'Go to Book Ride',
    },
    {
      step: 'Step 5',
      title: 'Match the vehicle number & share your 4-number code',
      desc: 'Your screen shows your driver’s name, phone number, vehicle number plate, and your 4-digit secret PIN. When the vehicle arrives, match the number plate and tell the driver your 4-digit PIN.',
      linkTo: '/safety',
      linkText: 'Read how safety works',
    },
    {
      step: 'Step 6',
      title: 'Reach safely, pay, and view receipts anytime',
      desc: 'Follow your trip on the map until you reach. If paying by Cash, hand over the shown fare. Every past trip, receipt, and refund stays saved under "Travel History" and "Wallet".',
      linkTo: '/wallet',
      linkText: 'Open Rider X Wallet',
    },
  ],
  buttonsHeading: 'What each button on this website means',
  buttonsSub: 'Not sure what a menu word means? Here is a plain guide to every section.',
  buttonGuide: [
    {
      name: 'Home',
      meaning: 'Check trip roads, minutes, and Rupee fares for free without signing in.',
    },
    {
      name: 'Vehicles',
      meaning: 'See pictures, seat count, luggage room, and per-km rates for all 9 ride types.',
    },
    {
      name: 'Services',
      meaning: 'Read about quick solo rides, family cars, airport pickups, and scheduled trips.',
    },
    {
      name: 'Safety',
      meaning: 'Learn about verified drivers, secret 4-number boarding PINs, and our 24/7 helpline.',
    },
    {
      name: 'Book Ride (after Sign In)',
      meaning: 'Choose pickup, drop, vehicle, and Cash / UPI / Wallet to call a driver.',
    },
    {
      name: 'Wallet & History (after Sign In)',
      meaning: 'Check your ₹ balance, add money by UPI, see old trips, and download simple bills.',
    },
  ],
  helpHeading: 'Built for everyday people across towns and cities',
  whoItHelps: [
    {
      label: 'First-Time Phone Users & Elders',
      title: 'Big clear numbers, hospital trips & human helpline',
      desc: 'Easy-to-read Rupee prices, comfortable cars for doctor visits or temple trips, and a 24-hour phone helpline (+91 1800-120-7433) if you ever feel stuck.',
    },
    {
      label: 'Shopkeepers, Workers & Students',
      title: 'Quick low-cost daily rides that do not waste time',
      desc: 'Choose Bike, Rickshaw, E-Rickshaw, or Auto to slip past crowded crossings on your daily trip to college, work, or shop.',
    },
    {
      label: 'Local Drivers',
      title: 'Work cleanly with verified ID and clear earnings',
      desc: 'Drivers can sign up on the Sign In page, submit licence and vehicle documents, turn availability on when ready to drive, and see every Rupee earned.',
    },
  ],
  faqHeading: 'Simple answers to common worries',
  quickAnswers: [
    {
      q: 'I do not use PhonePe, GPay, or ATM cards. Can I still ride?',
      a: 'Yes! Always choose "Cash" when booking your ride. You do not have to add any money to the Wallet or use a bank card — just pay cash directly to the driver after reaching.',
    },
    {
      q: 'Why does a new account Wallet show ₹0 when I first join?',
      a: 'Your Rider X Wallet starts clean at ₹0 so you never see confusing fake numbers. You only pay cash per ride, or add the exact Rupees you want via UPI whenever you like.',
    },
    {
      q: 'What if I booked a ride by mistake or my plan changes?',
      a: 'Go to "Bookings & Tracking" and tap Cancel before the driver starts the trip. If you already paid from your Rider X Wallet, eligible refunds return automatically to your Wallet.',
    },
    {
      q: 'How do I know I am getting into the right Auto or Car?',
      a: 'Check the vehicle number (like DL-01-RX-4821) and driver name on your screen before stepping inside, and never share your 4-number secret PIN with anyone until you sit in the right vehicle.',
    },
    {
      q: 'If I sign out of my account, will my Wallet money or old trips disappear?',
      a: 'No. Your Wallet Rupees, trip receipts, and profile stay safely saved on our server. Just sign back in with the same email and password anytime to see them again.',
    },
    {
      q: 'Who can I call if I need urgent help or forgot my password?',
      a: 'Call our 24/7 Safety Helpline at +91 1800-120-7433 for trip help, or click "Forgot Password?" on the Sign In screen to reset your password.',
    },
  ],
  ctaText: 'Check Your Trip Price Now (Free)',
};

const COPY_HI: AboutCopy = {
  tag: 'Rider X के बारे में — बिल्कुल आसान भाषा में',
  headline: 'हर किसी के लिए आसान सफर: बैठने से पहले किराया जानें, जाम से बचें और सुरक्षित यात्रा करें।',
  intro:
    'अगर आपने पहले कभी मोबाइल या कंप्यूटर से सवारी (ऑटो, बाइक या कार) बुक नहीं की है, तब भी यह वेबसाइट आप आसानी से चला सकते हैं। यहाँ कोई मुश्किल शब्द नहीं हैं। सवारी में बैठने से पहले ही आपको रुपये में पक्का किराया दिख जाता है और आप कैश (नकद) या UPI से पेमेंट कर सकते हैं।',
  benefitsHeading: 'Rider X आम लोगों की रोज़मर्रा में कैसे मदद करता है',
  benefitsSub: 'ये 6 आसान फायदे जो हर सफर में आपका समय, पैसा और चिंता बचाते हैं।',
  dailyBenefits: [
    {
      tag: 'मोलभाव की झंझट नहीं',
      title: 'बैठने से पहले ही पूरा किराया साफ दिखेगा',
      desc: 'मंज़िल पर पहुँचने के बाद पैसे को लेकर बहस नहीं होगी। कन्फर्म करने से पहले ही आपको शुरुआती किराया, किलोमीटर रेट और कुल रुपये साफ दिखाई देते हैं।',
    },
    {
      tag: 'जाम से बचाव',
      title: 'भीड़भाड़ और लाल बत्ती वाले जाम से बचें',
      desc: 'एक ही जाम वाली सड़क पर जाने की बजाय Rider X मैप पर 4 अलग-अलग रास्ते दिखाता है और बताता है कि अभी कौन-सा रास्ता जल्दी पहुँचाएगा।',
    },
    {
      tag: 'हर बजट की सवारी',
      title: 'बाइक, ई-रिक्शा, ऑटो से लेकर 8-सीटर कार तक',
      desc: 'बाज़ार अकेले जाना है? कम खर्च में बाइक, रिक्शा, ई-रिक्शा या ऑटो चुनें। परिवार, बुजुर्गों या सामान के साथ स्टेशन या अस्पताल जाना है? 4 से 8 सीट वाली कार चुनें।',
    },
    {
      tag: 'सुरक्षा कोड (PIN)',
      title: 'आपके 4 अंकों के सीक्रेट कोड के बिना सफर शुरू नहीं होगा',
      desc: 'बुकिंग के बाद स्क्रीन पर 4 अंकों का गुप्त नंबर दिखता है। पहले गाड़ी की नंबर प्लेट मिलाएँ, अंदर बैठें, और तभी ड्राइवर को वह 4 अंकों का कोड बताएं।',
    },
    {
      tag: 'कैश हमेशा चलेगा',
      title: 'बैंक ऐप या UPI नहीं है? सीधे नकद (Cash) दें',
      desc: 'सवारी बुक करने के लिए बैंक कार्ड या ऑनलाइन पेमेंट ज़रूरी नहीं है। बस "Cash" चुनें और सफर पूरा होने पर ड्राइवर को तय रुपये हाथ में दे दें।',
    },
    {
      tag: 'पक्का वॉलेट खाता',
      title: 'लॉगआउट करने पर भी आपके वॉलेट के पैसे सुरक्षित रहते हैं',
      desc: 'अगर आप UPI से Rider X वॉलेट में पैसे डालते हैं, तो लॉगआउट करने, ब्राउज़र बंद करने या दोबारा लॉगिन करने पर भी आपका बैलेंस बिल्कुल सुरक्षित वापस मिलता है।',
    },
  ],
  stepsHeading: 'वेबसाइट से सवारी कैसे बुक करें (आसान 6 कदम)',
  stepsSub: 'पहली बार इस्तेमाल कर रहे हैं? बस एक-एक करके ये 6 कदम अपनाएँ।',
  beginnerSteps: [
    {
      step: 'कदम 1',
      title: 'Home पेज पर दो जगहों के नाम लिखें',
      desc: 'Home पेज पर लिखें कि आप अभी कहाँ खड़े हैं ("Pickup") और कहाँ जाना चाहते हैं ("Destination"), या सीधे मैप पर दबाएँ। किराया देखना बिल्कुल मुफ़्त है।',
      linkTo: '/',
      linkText: 'मैप पर किराया देखें',
    },
    {
      step: 'कदम 2',
      title: '4 रास्ते और हर गाड़ी का किराया देखें',
      desc: 'मैप पर 4 रंग की सड़कें, पहुँचने का समय और किराया दिखेगा। अपनी पसंद की बाइक, ऑटो, ई-रिक्शा या कार चुन लें।',
      linkTo: '/fleet',
      linkText: 'सभी 9 गाड़ियाँ देखें',
    },
    {
      step: 'कदम 3',
      title: 'पहली बार अपना मुफ़्त खाता (Account) बनाएँ',
      desc: 'ऊपर "Sign In" दबाएँ और "Create Account" चुनें। अपना नाम, 10 अंकों का मोबाइल नंबर, ईमेल और पासवर्ड डालें। नया वॉलेट साफ ₹0 से शुरू होता है।',
      linkTo: '/auth',
      linkText: 'लॉगिन / नया खाता खोलें',
    },
    {
      step: 'कदम 4',
      title: 'Book Ride दबाएँ और Cash या Wallet चुनें',
      desc: 'लॉगिन के बाद "Book Ride" खोलें। जगह, रास्ता, गाड़ी और पेमेंट का तरीका (Cash, UPI या Wallet) चुनकर Confirm दबा दें।',
      linkTo: '/book',
      linkText: 'सवारी बुक करने जाएँ',
    },
    {
      step: 'कदम 5',
      title: 'गाड़ी नंबर मिलाएँ और 4 अंकों का कोड बताएं',
      desc: 'स्क्रीन पर ड्राइवर का नाम, फोन नंबर, गाड़ी नंबर और आपका 4 अंकों का सीक्रेट कोड दिखेगा। सही गाड़ी में बैठकर ही ड्राइवर को कोड बताएं।',
      linkTo: '/safety',
      linkText: 'सुरक्षा नियम पढ़ें',
    },
    {
      step: 'कदम 6',
      title: 'सफर पूरा करें, पेमेंट दें और रसीद देखें',
      desc: 'मैप पर सफर देखें। Cash चुना है तो पहुँचने पर पैसे दें। आपके सारे पुराने सफर और बिल "Travel History" और "Wallet" में सेव रहते हैं।',
      linkTo: '/wallet',
      linkText: 'मेरा वॉलेट खोलें',
    },
  ],
  buttonsHeading: 'वेबसाइट के हर बटन का आसान मतलब',
  buttonsSub: 'किसी अंग्रेज़ी शब्द को लेकर उलझन हो, तो यहाँ देखें कि किस बटन से क्या होता है।',
  buttonGuide: [
    {
      name: 'Home (होम)',
      meaning: 'बिना लॉगिन किए किसी भी दो जगह के बीच रास्ता, समय और मुफ़्त किराया देखने के लिए।',
    },
    {
      name: 'Vehicles (गाड़ियाँ)',
      meaning: 'बाइक, रिक्शा, ई-रिक्शा, ऑटो और कार की फोटो, सीटें और प्रति किलोमीटर किराया देखने के लिए।',
    },
    {
      name: 'Services (सेवाएँ)',
      meaning: 'रोज़ाना दफ्तर, बाज़ार, एयरपोर्ट और परिवार के साथ सफर की सुविधाएँ देखने के लिए।',
    },
    {
      name: 'Safety (सुरक्षा)',
      meaning: '4 अंकों का सुरक्षा पिन, जाँचे हुए ड्राइवर और 24 घंटे हेल्पलाइन नंबर जानने के लिए।',
    },
    {
      name: 'Book Ride (सवारी बुक करें)',
      meaning: 'लॉगिन करने के बाद अपने लिए तुरंत या बाद के समय की गाड़ी बुलाने के लिए।',
    },
    {
      name: 'Wallet & History',
      meaning: 'वॉलेट के रुपये देखने, UPI से पैसे जोड़ने, पुराने बिल और रिफंड देखने के लिए।',
    },
  ],
  helpHeading: 'शहर, कस्बे और गाँव के हर व्यक्ति के लिए उपयोगी',
  whoItHelps: [
    {
      label: 'बुजुर्ग और पहली बार चलाने वाले',
      title: 'बड़े साफ अक्षर, अस्पताल सफर और फोन हेल्पलाइन',
      desc: 'डॉक्टर, अस्पताल या मंदिर जाने के लिए आरामदायक कार चुनें और कोई दिक्कत आए तो 24/7 हेल्पलाइन (+91 1800-120-7433) पर बात करें।',
    },
    {
      label: 'दुकानदार, कामकाजी और छात्र',
      title: 'कम खर्च में जल्दी पहुँचने वाली सवारियाँ',
      desc: 'सुबह-शाम भीड़ में बाइक, रिक्शा, ई-रिक्शा या ऑटो से कम समय और कम पैसों में समय पर पहुँचें।',
    },
    {
      label: 'स्थानीय ड्राइवर भाई',
      title: 'सही कमाई और जाँचे हुए खाते के साथ काम',
      desc: 'ड्राइवर लॉगिन पेज पर लाइसेंस और गाड़ी के कागज़ जमा करके वेरीफाई होने के बाद अपनी हर ट्रिप और कमाई देख सकते हैं।',
    },
  ],
  faqHeading: 'आम सवालों के आसान जवाब',
  quickAnswers: [
    {
      q: 'मैं PhonePe, GPay या बैंक कार्ड नहीं चलाता। क्या मैं सवारी ले सकता हूँ?',
      a: 'हाँ! बुकिंग करते समय बस "Cash" चुनें। ऑनलाइन पैसे डालने की कोई ज़रूरत नहीं है — सफर खत्म होने पर ड्राइवर को नकद रुपये दे दें।',
    },
    {
      q: 'नया खाता बनाने पर वॉलेट में ₹0 क्यों दिखता है?',
      a: 'नए खाते में वॉलेट बिल्कुल साफ ₹0 से शुरू होता है ताकि कोई नकली बैलेंस न दिखे। आप सीधे Cash दे सकते हैं या UPI से जितने चाहें उतने रुपये जोड़ सकते हैं।',
    },
    {
      q: 'अगर गलती से बुकिंग हो जाए या प्लान बदल जाए तो क्या करें?',
      a: '"Bookings & Tracking" में जाकर सफर शुरू होने से पहले Cancel दबा दें। अगर वॉलेट से पैसे कटे थे, तो नियम के अनुसार रिफंड अपने आप वॉलेट में लौट आता है।',
    },
    {
      q: 'कैसे पहचानें कि हम सही ऑटो या कार में बैठ रहे हैं?',
      a: 'स्क्रीन पर दिखा गाड़ी नंबर (जैसे DL-01-RX-4821) और ड्राइवर का नाम मिलाएँ। जब तक सही गाड़ी में न बैठ जाएँ, किसी को अपना 4 अंकों का सीक्रेट कोड न बताएं।',
    },
    {
      q: 'लॉगआउट करने पर क्या वॉलेट के पैसे या पुरानी यात्राएँ मिट जाएँगी?',
      a: 'बिल्कुल नहीं। आपके वॉलेट का पैसा और पुराने सफर सुरक्षित सेव रहते हैं। दोबारा उसी ईमेल और पासवर्ड से लॉगिन करने पर सब कुछ ज्यों का त्यों मिल जाएगा।',
    },
    {
      q: 'अचानक मदद चाहिए या पासवर्ड भूल जाएँ तो क्या करें?',
      a: 'मदद के लिए +91 1800-120-7433 पर कॉल करें, या लॉगिन पेज पर "Forgot Password?" दबाकर नया पासवर्ड बना लें।',
    },
  ],
  ctaText: 'अभी मुफ़्त किराया और रास्ता देखें',
};

export const AboutPage: React.FC = () => {
  const [lang, setLang] = useState<'en' | 'hi'>('en');
  const copy = lang === 'hi' ? COPY_HI : COPY_EN;

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <main className="flex-1 mx-auto max-w-7xl w-full px-4 sm:px-6 py-12 space-y-12">
        {/* Welcome / Plain Promise + Easy Language Switch */}
        <section className="max-w-3xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-semibold rx-accent-text">{copy.tag}</p>
            <div
              className="inline-flex rounded-md border p-0.5 text-xs"
              style={{ borderColor: 'var(--rx-border-subtle)' }}
            >
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`rounded px-3 py-1 font-semibold transition ${
                  lang === 'en' ? 'bg-amber-400 text-slate-900' : 'opacity-80 hover:opacity-100'
                }`}
              >
                Simple English
              </button>
              <button
                type="button"
                onClick={() => setLang('hi')}
                className={`rounded px-3 py-1 font-semibold transition ${
                  lang === 'hi' ? 'bg-amber-400 text-slate-900' : 'opacity-80 hover:opacity-100'
                }`}
              >
                आसान हिंदी
              </button>
            </div>
          </div>

          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
            {copy.headline}
          </h1>
          <p className="text-sm sm:text-base opacity-80 leading-relaxed">{copy.intro}</p>
        </section>

        {/* How Rider X Helps People in Everyday Life */}
        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-xl font-bold">{copy.benefitsHeading}</h2>
            <p className="text-sm opacity-75">{copy.benefitsSub}</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {copy.dailyBenefits.map((item) => (
              <div key={item.title} className="glass-card rounded-lg p-6 space-y-2">
                <div className="text-xs font-semibold rx-accent-text">{item.tag}</div>
                <h3 className="text-base font-bold">{item.title}</h3>
                <p className="text-sm opacity-80 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Beginner Step-by-Step Guide */}
        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-xl font-bold">{copy.stepsHeading}</h2>
            <p className="text-sm opacity-75">{copy.stepsSub}</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {copy.beginnerSteps.map((s) => (
              <div
                key={s.step}
                className="glass-card rounded-lg p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2">
                  <div className="text-xs font-bold rx-accent-text">{s.step}</div>
                  <h3 className="text-base font-bold">{s.title}</h3>
                  <p className="text-sm opacity-80 leading-relaxed">{s.desc}</p>
                </div>
                <Link
                  to={s.linkTo}
                  className="inline-flex items-center gap-1.5 text-xs font-bold rx-accent-text hover:underline"
                >
                  {s.linkText} <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            ))}
          </div>
        </section>

        {/* What Each Button Means */}
        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-xl font-bold">{copy.buttonsHeading}</h2>
            <p className="text-sm opacity-75">{copy.buttonsSub}</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {copy.buttonGuide.map((b) => (
              <div key={b.name} className="glass-card rounded-lg p-5 space-y-1.5">
                <h3 className="text-sm font-bold rx-accent-text">{b.name}</h3>
                <p className="text-sm opacity-80 leading-relaxed">{b.meaning}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Who Can Use Rider X */}
        <section className="space-y-4">
          <h2 className="text-xl font-bold">{copy.helpHeading}</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {copy.whoItHelps.map((card) => (
              <div key={card.label} className="glass-card rounded-lg p-5 space-y-2">
                <div className="text-xs font-semibold rx-accent-text">{card.label}</div>
                <h3 className="text-base font-bold">{card.title}</h3>
                <p className="text-sm opacity-80 leading-relaxed">{card.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Everyday Doubts Answered Simply */}
        <section className="space-y-4">
          <h2 className="text-xl font-bold">{copy.faqHeading}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {copy.quickAnswers.map((qa) => (
              <div key={qa.q} className="glass-card rounded-lg p-5 space-y-1.5">
                <h3 className="text-sm font-bold">{qa.q}</h3>
                <p className="text-sm opacity-80 leading-relaxed">{qa.a}</p>
              </div>
            ))}
          </div>
        </section>

        <div>
          <Link
            to="/"
            className="rx-btn-primary inline-flex items-center gap-2 rounded-md px-5 py-2.5 text-sm"
          >
            {copy.ctaText} <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};

import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';

const dailyBenefits = [
  {
    title: 'Less waiting in heavy traffic',
    desc: 'Most maps push everyone onto the same short road even when it is jammed. Rider X checks four separate road paths for your trip and points out which road moves smoother and faster.',
  },
  {
    title: 'Exact price shown before you sit',
    desc: 'No guessing and no arguing after the ride ends. Before you confirm, we show the full fare in Rupees with the starting rate, per-kilometre charge, and any busy-hour fee clearly listed.',
  },
  {
    title: 'Vehicles for every budget and family size',
    desc: 'Going alone for a quick errand? Pick a low-cost Bike, Cycle Rickshaw, E-Rickshaw, or Auto. Travelling with parents, kids, or luggage? Choose a Hatchback, Sedan, SUV, or 8-Seater Van.',
  },
  {
    title: 'Safe boarding with a 4-digit secret code',
    desc: 'After you book, you get a private 4-digit ride code (OTP). Only share this code with your driver once you see the right vehicle and sit inside — your trip cannot start without it.',
  },
];

const beginnerSteps = [
  {
    step: 'Step 1',
    title: 'Check roads and fares for free',
    desc: 'Open the Home page. Type where you are (Pickup) and where you want to go (Destination), or simply tap two spots on the map. You immediately see 4 road options, travel time, and prices without even signing in.',
    linkTo: '/',
    linkText: 'Go to Home map',
  },
  {
    step: 'Step 2',
    title: 'Create your free account once',
    desc: 'When you are ready to book a ride, tap Login at the top and choose Create Account. Fill in your name, mobile number, email address, and a password you remember. Next time, sign in with that same email and password.',
    linkTo: '/auth',
    linkText: 'Sign In or Create Account',
  },
  {
    step: 'Step 3',
    title: 'Pick your vehicle and confirm',
    desc: 'On the Book Ride page, select a Bike, Auto, E-Rickshaw, or Car, pick one of the 4 highlighted road lines on the map, choose Cash, UPI, or Rider X Wallet, and tap Confirm.',
    linkTo: '/fleet',
    linkText: 'See all 9 vehicle choices',
  },
  {
    step: 'Step 4',
    title: 'Check vehicle number and share your code',
    desc: 'Your screen shows your driver’s name, phone number, and vehicle number plate. Match the number plate when your ride arrives, then tell your driver the 4-digit secret code to start the trip.',
    linkTo: '/safety',
    linkText: 'Read how ride safety works',
  },
  {
    step: 'Step 5',
    title: 'Pay simply and keep every receipt',
    desc: 'Pay in Cash at the end, or pay effortlessly from your Rider X Wallet (add money anytime using your UPI ID like @okicici or @ybl). All past trips, bills, and refunds stay saved in History and Wallet.',
    linkTo: '/wallet',
    linkText: 'Open Rider X Wallet',
  },
];

const whoItHelps = [
  {
    label: 'Daily Commuters',
    title: 'Reach college, shop, or office on time',
    desc: 'See how busy each road is before stepping out so you avoid getting trapped at jammed crossings during morning and evening rush hours.',
  },
  {
    label: 'Families & Elders',
    title: 'Simple screens, bigger cars, and human help',
    desc: 'Clear Rupee numbers, 5 to 8 seater car options, live trip map progress, and a 24/7 safety helpline (+91 1800-120-7433) keep family travel worry-free.',
  },
  {
    label: 'Local Drivers',
    title: 'Fair earnings with verified accounts',
    desc: 'Drivers can register on the Login page, upload license and vehicle papers for verification, go online when free, and view every trip earned.',
  },
];

const quickAnswers = [
  {
    q: 'Do I have to pay or sign up just to check ride prices?',
    a: 'No. Checking routes, distances, and prices on the Home map is 100% free and does not save anything until you choose to sign in and book.',
  },
  {
    q: 'What if I only want to pay with Cash?',
    a: 'Cash is always welcome. Simply choose Cash when booking your ride and hand the shown fare directly to your driver when you reach.',
  },
  {
    q: 'What happens if I cancel a ride I paid from my Wallet?',
    a: 'Open My Rides and tap Cancel before your ride starts. Eligible pre-paid amounts are returned straight back into your Rider X Wallet.',
  },
  {
    q: 'Who do I talk to if I get stuck or need help?',
    a: 'Call our 24/7 safety helpline at +91 1800-120-7433 anytime, or sign in and write to us on the Contact Us page.',
  },
];

export const AboutPage: React.FC = () => {
  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <main className="flex-1 mx-auto max-w-7xl w-full px-4 sm:px-6 py-12 space-y-12">
        {/* Welcome / Plain Promise */}
        <section className="max-w-3xl space-y-3">
          <p className="text-sm font-semibold rx-accent-text">About Rider X</p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
            Simple, honest rides — know your price, beat traffic, and travel safely.
          </h1>
          <p className="text-sm sm:text-base opacity-80 leading-relaxed">
            Rider X is made so anyone — even if you have never booked a ride online before — can check exact Rupee prices before travelling, pick a less crowded road, and reach their destination calmly without hidden fees or guesswork.
          </p>
        </section>

        {/* How Rider X Helps People Every Day */}
        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-xl font-bold">How Rider X helps you every day</h2>
            <p className="text-sm opacity-75">
              Four practical ways the website saves your time, money, and effort on every trip.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {dailyBenefits.map((item) => (
              <div key={item.title} className="glass-card rounded-lg p-6 space-y-2">
                <h3 className="text-base font-bold">{item.title}</h3>
                <p className="text-sm opacity-80 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Beginner Step-by-Step Guide */}
        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-xl font-bold">How to use this website (step by step)</h2>
            <p className="text-sm opacity-75">
              New to online ride booking? Just follow these five easy steps from start to finish.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {beginnerSteps.map((s) => (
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

        {/* Who Can Use Rider X */}
        <section className="space-y-4">
          <h2 className="text-xl font-bold">Built for passengers, families, and local drivers</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {whoItHelps.map((card) => (
              <div key={card.label} className="glass-card rounded-lg p-5 space-y-2">
                <div className="text-xs font-semibold rx-accent-text">{card.label}</div>
                <h3 className="text-base font-bold">{card.title}</h3>
                <p className="text-sm opacity-80 leading-relaxed">{card.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Everyday Answers for First-Time Users */}
        <section className="space-y-4">
          <h2 className="text-xl font-bold">Common questions from first-time users</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {quickAnswers.map((qa) => (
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
            Try Free Fare &amp; Road Checker <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};

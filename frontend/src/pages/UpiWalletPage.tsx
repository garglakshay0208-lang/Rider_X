import React from 'react';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';
import { UpiIdWalletPanel } from '../components/UpiIdWalletPanel';
import { useAuth } from '../context/AuthContext';

export const UpiWalletPage: React.FC = () => {
  const { user } = useAuth();

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {!user && <PublicNavbar />}
      <main className="flex-1 max-w-6xl w-full mx-auto px-3 sm:px-6 py-6 space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">UPI ID Wallet</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Create and manage a persistent digital wallet using only your UPI ID.
          </p>
        </div>
        <UpiIdWalletPanel defaultName={user?.full_name || ''} />
      </main>
      {!user && <PublicFooter />}
    </div>
  );
};

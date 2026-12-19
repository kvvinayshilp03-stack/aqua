import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import type { AppPage, FarmerProfile } from '../types';

interface HeaderProps {
  currentPage: AppPage;
  onNavigate: (page: AppPage) => void;
  farmer: FarmerProfile | null;
  isAdmin: boolean;
  isSignedIn: boolean;
  onSignOut: () => void;
}

export function Header({
  currentPage,
  onNavigate,
  farmer,
  isAdmin,
  isSignedIn,
  onSignOut,
}: HeaderProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems: Array<{ id: AppPage; label: string }> = [
    { id: 'home', label: 'Home' },
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'timings-alerts', label: 'Timings & Alerts' },
    { id: 'google-chat', label: 'Google Chat' },
    { id: isAdmin ? 'admin-portal' : 'admin-login', label: 'Admin Portal' },
  ];

  const handleNav = (page: AppPage) => {
    setMobileMenuOpen(false);
    onNavigate(page);
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => handleNav('home')}
          className="text-xl font-bold tracking-tight text-emerald-800 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 rounded"
        >
          AQUA ALERT
        </button>

        {/* Zone 2: Concise Single-Line Text Navigation Links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          {navItems.map((item) => {
            const active =
              currentPage === item.id ||
              (item.id === 'admin-login' && currentPage === 'admin-portal');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 ${
                  active
                    ? 'text-emerald-800 border-emerald-700 font-semibold'
                    : 'text-slate-600 border-transparent hover:text-slate-900 hover:border-slate-300'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center gap-3 shrink-0">
          {isSignedIn ? (
            <button
              type="button"
              onClick={onSignOut}
              className="hidden md:inline-flex items-center px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title={farmer ? `Signed in as ${farmer.farmerName}` : 'Sign out'}
            >
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleNav('farmer-login')}
              className="hidden md:inline-flex items-center px-4 py-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Farmer Login
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100"
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileMenuOpen && (
        <div className="md:hidden border-t border-slate-200 bg-white px-6 py-4 space-y-2">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNav(item.id)}
              className={`block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium ${
                currentPage === item.id
                  ? 'bg-emerald-50 text-emerald-800 font-semibold'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              {item.label}
            </button>
          ))}
          <div className="pt-2 border-t border-slate-200">
            {isSignedIn ? (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onSignOut();
                }}
                className="w-full px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg"
              >
                Sign Out
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleNav('farmer-login')}
                className="w-full px-4 py-2.5 text-sm font-semibold text-white bg-emerald-700 rounded-lg"
              >
                Farmer Login
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}

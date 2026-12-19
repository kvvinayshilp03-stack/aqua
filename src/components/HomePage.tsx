import { useState } from 'react';
import {
  ArrowRight,
  BellRing,
  Clock,
  Droplets,
  MessageSquare,
  ShieldCheck,
  Sprout,
  Volume2,
} from 'lucide-react';
import type { AppPage } from '../types';

interface HomePageProps {
  onNavigate: (page: AppPage) => void;
  isSignedIn: boolean;
  isAdmin: boolean;
}

function SafeImage({
  src,
  alt,
  className,
  fallbackTitle,
}: {
  src: string;
  alt: string;
  className: string;
  fallbackTitle: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div
        className={`${className} bg-gradient-to-br from-emerald-800 via-emerald-700 to-sky-800 flex flex-col items-center justify-center p-6 text-white`}
      >
        <Droplets className="w-10 h-10 mb-2 opacity-90" />
        <span className="text-sm font-semibold text-center">{fallbackTitle}</span>
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export function HomePage({ onNavigate, isSignedIn, isAdmin }: HomePageProps) {
  return (
    <div className="bg-slate-50 text-slate-900">
      {/* Hero Section with Agricultural Backdrop */}
      <section className="relative overflow-hidden bg-slate-900">
        <div className="absolute inset-0">
          <SafeImage
            src="/src/assets/images/hero_smart_irrigation_1797570373956.jpg"
            alt="Precision agricultural irrigation system watering green crops at sunrise"
            className="w-full h-full object-cover"
            fallbackTitle="Smart Irrigation Fields"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-slate-950/90 via-slate-900/75 to-slate-900/45" />
        </div>

        <div className="relative max-w-7xl mx-auto px-6 py-20 lg:py-28">
          <div className="max-w-2xl">
            <p className="text-sm font-semibold tracking-wide text-emerald-300 mb-3">
              AQUA ALERT · Smart Irrigation Reminder System
            </p>
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-white leading-[1.1] [text-wrap:balance] mb-5">
              Save Water, Grow Better!
            </h1>
            <p className="text-base sm:text-lg text-slate-200 leading-relaxed mb-8">
              Calculate exact irrigation schedules from your crop type, soil moisture retention,
              planting stage, and live field weather. Receive timely SMS reminders, browser alerts,
              and audible alarms so crops never miss critical watering.
            </p>

            {/* Primary Hero Portals */}
            <div className="flex flex-wrap items-center gap-3">
              {isSignedIn ? (
                <button
                  type="button"
                  onClick={() => onNavigate('dashboard')}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Open Farmer Dashboard
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigate('farmer-login')}
                    className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Farmer Login
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('farmer-register')}
                    className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-slate-900 bg-white hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Farmer Registration
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => onNavigate(isAdmin ? 'admin-portal' : 'admin-login')}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-sky-700/90 hover:bg-sky-600 border border-sky-400/40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                Admin Login
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Core Agricultural Benefits Strip */}
      <section className="max-w-7xl mx-auto px-6 py-16">
        <div className="max-w-2xl mb-12">
          <p className="text-sm font-semibold text-sky-700 mb-2">Smart Irrigation Workflow</p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
            Precision watering schedules built for real farm conditions
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Primary Asymmetric Feature Card */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            <div className="h-64 sm:h-72 overflow-hidden">
              <SafeImage
                src="/src/assets/images/feature_drip_soil_1797570374304.jpg"
                alt="Drip irrigation emitter watering young tomato plants in dark loamy soil"
                className="w-full h-full object-cover"
                fallbackTitle="Crop & Soil Calculation"
              />
            </div>
            <div className="p-6 sm:p-8 flex-1 flex flex-col justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500 mb-2">
                  01 · Crop &amp; Soil Moisture Engine
                </p>
                <h3 className="text-xl font-bold text-slate-900 mb-3">
                  Tailored intervals for every crop and soil profile
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed mb-6">
                  Combine crop water demand (Rice, Tomato, Wheat, Maize, Sugarcane, Cotton) with
                  soil drainage speed (Sandy, Clay, Loamy, Black, Red), growth stage from planting
                  date, and live village weather to determine exact next watering timestamps.
                </p>
              </div>
              <div className="grid grid-cols-3 gap-4 pt-5 border-t border-slate-100">
                <div>
                  <div className="font-mono tabular-nums text-lg font-bold text-emerald-700">
                    10+ Crops
                  </div>
                  <div className="text-xs text-slate-500">Agronomic presets</div>
                </div>
                <div>
                  <div className="font-mono tabular-nums text-lg font-bold text-sky-700">
                    5 Soils
                  </div>
                  <div className="text-xs text-slate-500">Retention factors</div>
                </div>
                <div>
                  <div className="font-mono tabular-nums text-lg font-bold text-slate-900">
                    Live Weather
                  </div>
                  <div className="text-xs text-slate-500">Rain &amp; heat adjusted</div>
                </div>
              </div>
            </div>
          </div>

          {/* Secondary Stacked Capabilities */}
          <div className="lg:col-span-5 flex flex-col gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 flex-1">
              <div className="flex items-start gap-4">
                <div className="w-10 h-10 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
                  <MessageSquare className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 mb-1.5">
                    Automatic SMS Gateway Alerts
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Dispatches advance preparation alerts before watering time and a final SMS
                    reminder directly to the farmer&apos;s mobile number when irrigation is due.
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 flex-1">
              <div className="flex items-start gap-4">
                <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <Volume2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 mb-1.5">
                    Audible Alarm &amp; Browser Notifications
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Plays a clear watering chime with an interactive popup featuring Stop Alarm,
                    Snooze, and Mark Watered controls alongside native device notifications.
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 flex-1">
              <div className="flex items-start gap-4">
                <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-800 flex items-center justify-center shrink-0">
                  <Clock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 mb-1.5">
                    Live Countdowns &amp; Weekly Planner
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Track real-time second-by-second countdowns for every field plot, review
                    today&apos;s and weekly schedules, and log completed watering cycles in one tap.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Visual Field & Farmer Showcase */}
      <section className="bg-white border-y border-slate-200 py-16">
        <div className="max-w-7xl mx-auto px-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-stretch">
            <div className="border border-slate-200 rounded-xl overflow-hidden flex flex-col">
              <div className="h-60 overflow-hidden">
                <SafeImage
                  src="/src/assets/images/feature_rice_paddy_1797570374190.jpg"
                  alt="Irrigated emerald rice paddy terraces with water channels"
                  className="w-full h-full object-cover"
                  fallbackTitle="Field Irrigation Monitoring"
                />
              </div>
              <div className="p-6 flex-1">
                <div className="flex items-center gap-2 text-xs text-slate-500 mb-2">
                  <Sprout className="w-4 h-4 text-emerald-700" />
                  <span>Field Water Conservation</span>
                </div>
                <h3 className="text-lg font-bold text-slate-900 mb-2">
                  Prevent over-watering and protect root health
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Adjusts schedules automatically when heavy rainfall arrives or heat spikes raise
                  evapotranspiration—conserving groundwater while improving crop yield consistency.
                </p>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden flex flex-col">
              <div className="h-60 overflow-hidden">
                <SafeImage
                  src="/src/assets/images/feature_farmer_field_1797570373851.jpg"
                  alt="Farmer checking irrigation schedule reminders on mobile phone in the field"
                  className="w-full h-full object-cover"
                  fallbackTitle="Mobile Field Reminders"
                />
              </div>
              <div className="p-6 flex-1">
                <div className="flex items-center gap-2 text-xs text-slate-500 mb-2">
                  <BellRing className="w-4 h-4 text-sky-700" />
                  <span>Farmer-First Field Alerts</span>
                </div>
                <h3 className="text-lg font-bold text-slate-900 mb-2">
                  Built for rapid updates right from the field
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Farmers receive plain-language SMS instructions on any phone and can update
                  last watering timestamps from mobile, tablet, or desktop in seconds.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="max-w-7xl mx-auto px-6 py-10 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-slate-500">
        <div>
          <span className="font-semibold text-slate-800">AQUA ALERT</span>
          <span className="mx-2" aria-hidden="true">·</span>
          <span>AQUA ALERT – Smart Reminders, Healthy Crops, Better Farming!</span>
        </div>
        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => onNavigate('farmer-register')}
            className="hover:text-slate-900 transition-colors cursor-pointer"
          >
            Register
          </button>
          <button
            type="button"
            onClick={() => onNavigate('timings-alerts')}
            className="hover:text-slate-900 transition-colors cursor-pointer"
          >
            Timings &amp; Alerts
          </button>
          <button
            type="button"
            onClick={() => onNavigate(isAdmin ? 'admin-portal' : 'admin-login')}
            className="hover:text-slate-900 transition-colors cursor-pointer"
          >
            Admin Portal
          </button>
        </div>
      </footer>
    </div>
  );
}

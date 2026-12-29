import React from 'react';
import { Home, Gamepad2, Compass, MessageCircle, Smile } from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { MainTab } from '../types';
import { marahDesign } from '../design/marahDesign';

const MOBILE_TABS: Array<{
  id: MainTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'rooms', label: 'الغرف', icon: Home },
  { id: 'games', label: 'الألعاب', icon: Gamepad2 },
  { id: 'square', label: 'الساحة', icon: Compass },
  { id: 'messages', label: 'الرسائل', icon: MessageCircle },
  { id: 'me', label: 'حسابي', icon: Smile },
];

export const BottomNav: React.FC = () => {
  const { activeTab, setActiveTab, setActiveRoomId } = useAppSelector(
    ({ activeTab, setActiveTab, setActiveRoomId }) => ({ activeTab, setActiveTab, setActiveRoomId }),
    shallowEqual
  );

  const handleSelect = (tab: MainTab) => {
    if (tab !== 'games') {
      setActiveRoomId(null);
    }
    setActiveTab(tab);
  };

  return (
    <nav
      aria-label="التنقل الرئيسي"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-[calc(4rem+env(safe-area-inset-bottom,0px))] pb-safe bg-[#120A30]/96 backdrop-blur-xl border-t border-amber-300/30 shadow-[0_-4px_16px_rgba(15,23,42,0.05)]"
    >
      <div className="grid grid-cols-5 h-full max-w-lg mx-auto">
        {MOBILE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSelect(tab.id)}
              aria-current={active ? 'page' : undefined}
              className={`group relative min-h-[44px] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                active ? 'text-amber-300' : 'text-violet-200/80 hover:text-white'
              }`}
            >
              <span className="relative flex items-center justify-center">
                {active ? (
                  <span className="relative w-8 h-8 rounded-full p-[2px] overflow-hidden shadow-[0_2px_14px_rgba(139,92,246,0.55)] flex items-center justify-center">
                    <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-purple-glow-ring" />
                    <span className="relative z-10 w-full h-full rounded-full bg-gradient-to-br from-amber-300 to-amber-500 text-[#2A1600] border border-amber-100 flex items-center justify-center">
                      <Icon className="w-4 h-4" />
                    </span>
                  </span>
                ) : (
                  <span className="w-8 h-8 rounded-full p-[1.5px] bg-violet-400/30 shadow-[0_1px_6px_rgba(124,58,237,0.16)] flex items-center justify-center transition-transform group-hover:scale-105">
                    <span className="w-full h-full rounded-full bg-white/10 text-violet-100 flex items-center justify-center">
                      <Icon className="w-4 h-4 shrink-0" />
                    </span>
                  </span>
                )}

              </span>

              <span
                className={`text-[11px] whitespace-nowrap leading-none ${
                  active ? 'font-extrabold text-amber-300' : 'font-semibold text-violet-200/80'
                }`}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

// Nav order is the design-system hierarchy: rooms > games > square > messages > me
void marahDesign.hierarchy.mainTabs;

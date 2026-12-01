import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ExternalLink, Phone, X } from 'lucide-react';

const INDIA_EMERGENCY_NUMBERS: Array<{
  number: string;
  label: string;
  tel: string;
}> = [
  { number: '112', label: 'Emergency', tel: 'tel:112' },
  { number: '100', label: 'Police', tel: 'tel:100' },
  { number: '101', label: 'Fire', tel: 'tel:101' },
  { number: '102', label: 'Ambulance', tel: 'tel:102' },
  { number: '1070', label: 'Disaster Relief', tel: 'tel:1070' },
  { number: '1098', label: 'Child Helpline', tel: 'tel:1098' },
];

export const EmergencyCallButton: React.FC = () => {
  const [open, setOpen] = useState(false);
  const popoverId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLAnchorElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const getFocusableElements = (): HTMLElement[] => {
    const root = popoverRef.current;
    if (!root) return [];
    return Array.from(
      root.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    );
  };

  useEffect(() => {
    if (!open) return;

    const focusFirst = window.requestAnimationFrame(() => {
      const items = getFocusableElements();
      if (items.length > 0) {
        items[0].focus();
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }

      if (e.key === 'Tab') {
        const items = getFocusableElements();
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !popoverRef.current?.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !popoverRef.current?.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    const handlePointerOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('mousedown', handlePointerOutside, true);
    document.addEventListener('touchstart', handlePointerOutside, true);

    return () => {
      window.cancelAnimationFrame(focusFirst);
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('mousedown', handlePointerOutside, true);
      document.removeEventListener('touchstart', handlePointerOutside, true);
    };
  }, [open]);

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const isCoarseTouchPhone =
      typeof window !== 'undefined' &&
      window.matchMedia('(hover: none) and (pointer: coarse)').matches;

    if (isCoarseTouchPhone) {
      // Allow native tel:112 phone dialer launch directly on mobile phones
      return;
    }

    // On desktop, open the accessible helpline popover with click-to-call links
    e.preventDefault();
    setOpen((prev) => !prev);
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <a
        ref={triggerRef}
        href="tel:112"
        onClick={handleLinkClick}
        aria-label="Call emergency number 112"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        className="emergency-cta-btn inline-flex items-center justify-center gap-1.5 sm:gap-2 min-h-[44px] min-w-[44px] px-3 sm:px-3.5 rounded-lg text-white font-bold text-xs sm:text-sm whitespace-nowrap shrink-0 cursor-pointer select-none transition-transform hover:brightness-110 active:scale-[0.98] focus-visible:outline-2 focus-visible:!outline-white focus-visible:outline-offset-2"
        style={{ textShadow: '0 1px 2px rgba(60, 0, 10, 0.5)' }}
      >
        <Phone className="w-4 h-4 shrink-0 text-white" aria-hidden="true" />
        <span className="sm:hidden">112</span>
        <span className="hidden sm:inline">Emergency 112</span>
        <ChevronDown
          className={`hidden md:inline w-3.5 h-3.5 text-white transition-transform ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </a>

      {open && (
        <div
          id={popoverId}
          ref={popoverRef}
          role="dialog"
          aria-modal="true"
          aria-label="Emergency helpline numbers"
          className="absolute right-0 top-full mt-2 w-72 sm:w-80 rounded-lg border border-obsidian-border bg-obsidian-panel shadow-2xl z-50 overflow-hidden"
        >
          <div className="px-3.5 py-2.5 border-b border-obsidian-border bg-obsidian-raised flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Phone className="w-4 h-4 text-[#FF6B6B]" aria-hidden="true" />
              <span className="text-xs font-bold uppercase tracking-wider text-white">
                Quick Emergency Dial
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus();
              }}
              aria-label="Close emergency numbers popover"
              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded text-obsidian-muted hover:text-white hover:bg-obsidian-panel cursor-pointer focus-visible:outline-2 focus-visible:!outline-white focus-visible:outline-offset-1"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <ul className="p-2 space-y-1">
            {INDIA_EMERGENCY_NUMBERS.map((item) => (
              <li key={item.number}>
                <a
                  href={item.tel}
                  className="flex items-center justify-between min-h-[44px] px-3 py-2 rounded-md text-sm text-white hover:bg-obsidian-raised transition-colors focus-visible:outline-2 focus-visible:!outline-white focus-visible:outline-offset-1"
                >
                  <span className="flex items-center gap-2.5 font-medium">
                    <Phone className="w-3.5 h-3.5 text-[#FF6B6B] shrink-0" aria-hidden="true" />
                    <span className="font-mono font-bold text-white tabular-nums">
                      {item.number}
                    </span>
                    <span className="text-obsidian-text">{item.label}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-obsidian-highlight">
                    Dial
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </span>
                </a>
              </li>
            ))}
          </ul>

          <div className="px-3.5 py-2.5 border-t border-obsidian-border bg-obsidian-page space-y-1">
            <p className="text-[11px] font-medium text-obsidian-warning">
              Numbers for India. Verify before relying on them.
            </p>
            <p className="text-[11px] text-obsidian-muted">
              Clicking opens your device phone dialer only. Emergency services are not contacted automatically.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};

interface RmedLogoProps {
  variant?: 'dark' | 'light';
  showSubtext?: boolean;
}

export function RmedLogo({ variant = 'light', showSubtext = false }: RmedLogoProps) {
  const wordColor = variant === 'dark' ? 'text-white' : 'text-[#0f223d]';
  const subColor = variant === 'dark' ? 'text-slate-300' : 'text-slate-500';

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      {/* Crisp vector emblem matching RMED Joint Venture identity */}
      <svg
        width="34"
        height="26"
        viewBox="0 0 34 26"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
        aria-hidden="true"
      >
        <path d="M2 20L10 6H20L12 20H2Z" fill="#B91C1C" />
        <path d="M13 20L21 6H27L19 20H13Z" fill={variant === 'dark' ? '#F97316' : '#0F223D'} />
        <path d="M23 20L28 11H32L27 20H23Z" fill="#D4AF37" />
      </svg>

      <div className="leading-none">
        <div className={`text-xl font-extrabold tracking-tight ${wordColor}`} dir="ltr">
          rmed
        </div>
        {showSubtext && (
          <div className={`text-[9px] font-bold tracking-[0.18em] uppercase mt-0.5 ${subColor}`} dir="ltr">
            Joint Venture
          </div>
        )}
      </div>
    </div>
  );
}

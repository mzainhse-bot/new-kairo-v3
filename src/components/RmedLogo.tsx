export const RMED_LOGO_SRC =
  '/assets/aistudio/WhatsApp_Image_2026-10-27_at_8.28.09_PM_2cc34572.jpeg';

export type RmedLogoSize = 'sm' | 'md' | 'lg' | 'badge' | 'badgeSm';

interface RmedLogoProps {
  variant?: 'dark' | 'light';
  showSubtext?: boolean;
  size?: RmedLogoSize;
  className?: string;
}

const SIZE_CLASSES: Record<RmedLogoSize, string> = {
  sm: 'h-6',
  md: 'h-9',
  lg: 'h-12',
  badge: 'h-11',
  badgeSm: 'h-7',
};

export function RmedLogo({
  variant = 'light',
  size = 'md',
  className = '',
}: RmedLogoProps) {
  const heightClass = SIZE_CLASSES[size];
  const imgEl = (
    <img
      src={RMED_LOGO_SRC}
      alt="RMED Joint Venture"
      crossOrigin="anonymous"
      draggable={false}
      className={`${heightClass} w-auto max-w-full object-contain select-none block`}
    />
  );

  if (variant === 'dark') {
    return (
      <div
        className={`rmed-keep-light inline-flex items-center justify-center shrink-0 bg-white rounded-lg px-2.5 py-1 shadow-xs select-none ${className}`}
      >
        {imgEl}
      </div>
    );
  }

  return (
    <div className={`inline-flex items-center justify-center shrink-0 select-none ${className}`}>
      {imgEl}
    </div>
  );
}

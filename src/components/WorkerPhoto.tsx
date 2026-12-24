import { useEffect, useState } from 'react';
import { User } from 'lucide-react';
import { safePhotoSrc } from '../lib/validation';

interface WorkerPhotoProps {
  src?: string;
  alt: string;
  className?: string;
  compact?: boolean;
}

export function WorkerPhoto({ src, alt, className = '', compact = false }: WorkerPhotoProps) {
  const [failed, setFailed] = useState(false);
  const safeUrl = safePhotoSrc(src);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!safeUrl || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#0f2a4d] text-[#d4af37] select-none shrink-0 ${className}`}
        aria-label={alt}
      >
        <User className={compact ? 'w-5 h-5' : 'w-8 h-8'} strokeWidth={1.75} />
        {!compact && (
          <span className="text-[10px] font-semibold tracking-wider mt-1">
            بدون صورة
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={safeUrl}
      alt={alt}
      crossOrigin="anonymous"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover bg-slate-100 shrink-0 ${className}`}
    />
  );
}

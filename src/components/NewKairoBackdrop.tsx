export const NEWKAIRO_BG_SRC = '/assets/newkairo-hero.jpg';

interface NewKairoBackdropProps {
  /** 'hero' keeps NEWKAIRO landmarks clear (~45–55% dark gradient); 'dashboard' adds light frosted veil (~85%); 'dashboardDark' adds deep dark blurred veil (~85%). */
  variant: 'hero' | 'dashboard' | 'dashboardDark';
}

export function NewKairoBackdrop({ variant }: NewKairoBackdropProps) {
  return (
    <div
      className="no-print fixed inset-0 -z-10 pointer-events-none overflow-hidden select-none"
      aria-hidden="true"
    >
      <img
        src={NEWKAIRO_BG_SRC}
        alt=""
        draggable={false}
        className="w-full h-full object-cover object-center"
      />
      {variant === 'hero' ? (
        <div className="absolute inset-0 bg-gradient-to-b from-slate-950/60 via-slate-900/45 to-slate-950/75" />
      ) : variant === 'dashboardDark' ? (
        <div className="absolute inset-0 bg-slate-950/85 backdrop-blur-md" />
      ) : (
        <div className="absolute inset-0 bg-[#f4f6f9]/85 backdrop-blur-md" />
      )}
    </div>
  );
}

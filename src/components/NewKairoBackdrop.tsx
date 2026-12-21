export const NEWKAIRO_BG_SRC = '/assets/newkairo-hero.jpg';

interface NewKairoBackdropProps {
  /** 'hero' keeps NEWKAIRO landmarks clear (~35–50% gradient); 'dashboard' and 'dashboardDark' use a light dark tint (bg-slate-950/35 backdrop-blur-[1px]) so the project stays vivid behind glass cards. */
  variant: 'hero' | 'dashboard' | 'dashboardDark';
}

export function NewKairoBackdrop({ variant }: NewKairoBackdropProps) {
  return (
    <div
      className="no-print fixed inset-0 -z-10 pointer-events-none overflow-hidden select-none bg-slate-950"
      aria-hidden="true"
    >
      <img
        src={NEWKAIRO_BG_SRC}
        alt=""
        draggable={false}
        className="w-full h-full object-cover object-center"
      />
      {variant === 'hero' ? (
        <div className="absolute inset-0 bg-gradient-to-b from-slate-950/45 via-slate-950/30 to-slate-950/55" />
      ) : (
        <div className="absolute inset-0 bg-slate-950/35 backdrop-blur-[1px]" />
      )}
    </div>
  );
}

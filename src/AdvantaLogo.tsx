export const AdvantaLogo = ({
  className = "size-12",
  showText = false,
  textClassName = "text-[9px] font-extrabold text-white uppercase tracking-[0.2em] mt-1 leading-none",
}: {
  className?: string;
  showText?: boolean;
  textClassName?: string;
}) => (
  <span className="inline-flex flex-col items-center justify-center shrink-0">
    <span
      className={`relative overflow-hidden inline-flex items-center justify-center shrink-0 ${className}`}
    >
      <img
        src="/assets/aistudio/File_-_2026-12-15T13_58_25_9ab78708.863Z"
        alt="RADAR Logo"
        referrerPolicy="no-referrer"
        className="w-full h-full object-contain scale-[2.85] pointer-events-none select-none"
      />
    </span>
    {showText && <span className={textClassName}>RADAR</span>}
  </span>
);

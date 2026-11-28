export function Logo({ size = 20, className }: { size?: number; className?: string }) {
  return <img className={className} src="/icons/logo.svg" width={size} height={size} alt="" />;
}

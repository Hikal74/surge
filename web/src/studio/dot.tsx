import { DOTS } from './model';

export const ProviderDot = ({ p }: { p: string }) => <span className="p-dot" style={{ background: DOTS[p] ?? 'var(--hi)' }} />;

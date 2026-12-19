import type { ComponentProps } from 'react';
import { cn } from '../cn.ts';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'agent';
type Size = 'sm' | 'md' | 'lg';

const base =
  'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-ink border-2 border-ink font-semibold transition-[transform,box-shadow,background-color,opacity] duration-150 ease-out-quart disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none';
const variants: Record<Variant, string> = {
  primary: 'bg-signal text-signal-ink shadow-ink-sm hover:bg-[#f6c973]',
  secondary: 'bg-surface-3 text-text shadow-ink-sm hover:bg-[#2a3a4d]',
  ghost:
    'border-transparent bg-transparent text-text-dim shadow-none hover:bg-surface-2 hover:text-text active:translate-x-0 active:translate-y-0',
  danger: 'bg-[#3a1a1d] text-[#ffb4b3] shadow-ink-sm hover:bg-[#4a2024]',
  agent: 'text-cave shadow-ink-sm hover:brightness-110',
};
const sizes: Record<Size, string> = {
  sm: 'h-8 px-3 text-xs',
  md: 'h-10 px-4 text-sm',
  lg: 'h-12 px-6 text-base',
};

export function buttonClass(variant: Variant = 'secondary', size: Size = 'md', className?: string) {
  return cn(base, variants[variant], sizes[size], className);
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  type = 'button',
  ...props
}: ComponentProps<'button'> & { variant?: Variant; size?: Size }) {
  return <button type={type} className={buttonClass(variant, size, className)} {...props} />;
}

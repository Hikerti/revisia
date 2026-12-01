import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { clsx } from 'clsx';
// shadcn/ui composition: semantic native button, optional Slot, forwarded ref.
export const Button = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'primary' | 'outline' | 'ghost' | 'danger';
    asChild?: boolean;
  }
>(({ className, variant = 'primary', asChild, ...props }, ref) => {
  const Comp = asChild ? Slot : 'button';
  return <Comp ref={ref} className={clsx('button', `button-${variant}`, className)} {...props} />;
});
Button.displayName = 'Button';

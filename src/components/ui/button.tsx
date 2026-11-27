import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-[12px] font-medium transition-colors transition-transform duration-120 cursor-pointer disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-1 focus-visible:outline-[var(--accent-border)] active:scale-[0.98]",
  {
    variants: {
      variant: {
        default: "bg-[var(--text-primary)] text-[var(--surface-base)] hover:opacity-90",
        secondary:
          "border border-[var(--glass-border)] bg-[var(--surface-card)] text-[var(--text-primary)] hover:bg-white/8",
        ghost: "text-[var(--text-secondary)] hover:bg-white/6 hover:text-[var(--text-primary)]",
        accent:
          "border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent-soft)]",
      },
      size: {
        default: "h-8 px-3",
        sm: "h-7 px-2.5 text-[12px]",
        lg: "h-9 px-4 text-[13px]",
        icon: "h-8 w-8",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
);
Button.displayName = "Button";

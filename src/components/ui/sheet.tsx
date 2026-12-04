import * as SheetPrimitive from "@radix-ui/react-dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { X } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";
import { useTranslation } from "@/contexts/LanguageContext";
import { useExclusiveOverlayState } from "@/hooks/useExclusiveOverlay";

interface SheetProps extends React.ComponentProps<typeof SheetPrimitive.Root> {
  /**
   * Arkusz otwierany Z WNĘTRZA dialogu (np. filtry w oknie wyboru ćwiczeń):
   * to warstwa NAD rodzicem, więc nie ogłasza otwarcia i nie zamyka okna, w
   * którym siedzi (ten sam kontrakt co AlertDialog). Razem z `nested` na
   * SheetContent, który podnosi warstwę ponad DialogContent.
   */
  nested?: boolean;
}

const NESTED_OVERLAY_OPTIONS = { announce: false } as const;

const Sheet = ({ open: controlledOpen, defaultOpen, onOpenChange, nested, ...props }: SheetProps) => {
  const [open, setOpen] = useExclusiveOverlayState(
    controlledOpen,
    defaultOpen,
    onOpenChange,
    nested ? NESTED_OVERLAY_OPTIONS : undefined,
  );
  return <SheetPrimitive.Root {...props} open={open} onOpenChange={setOpen} />;
};

const SheetTrigger = SheetPrimitive.Trigger;

const SheetClose = SheetPrimitive.Close;

const SheetPortal = SheetPrimitive.Portal;

const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    data-app-overlay
    data-radix-overlay
    data-modal-layer
    className={cn(
      "fixed inset-0 z-50 bg-black/80 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className,
    )}
    {...props}
    ref={ref}
  />
));
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName;

// WP-F (X27): bg-background per strona, nie w bazie — bottom sheety dostają
// taflę .kinetic-glass-sheet (utility bg-background z bazy wygrywałby z klasą
// warstwy components i dusił glass).
const sheetVariants = cva(
  "fixed z-[51] gap-4 p-6 shadow-lg transition-transform ease-in-out data-[state=closed]:pointer-events-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:duration-300 data-[state=open]:duration-500",
  {
    variants: {
      side: {
        top: "inset-x-0 top-0 border-b bg-background data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top",
        bottom:
          "kinetic-glass-sheet inset-x-0 bottom-[var(--keyboard-inset,0px)] max-h-[calc(100dvh-var(--keyboard-inset,0px))] overflow-y-auto overscroll-contain pb-[calc(1.5rem+env(safe-area-inset-bottom))] data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
        left: "inset-y-0 left-0 h-full w-3/4 border-r bg-background data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left sm:max-w-sm",
        right:
          "inset-y-0 right-0 h-full w-3/4  border-l bg-background data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-sm",
      },
    },
    defaultVariants: {
      side: "right",
    },
  },
);

interface SheetContentProps
  extends React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>,
    VariantProps<typeof sheetVariants> {
  /** Arkusz nad otwartym dialogiem: tło i treść o warstwę wyżej niż DialogContent (z-[51]). */
  nested?: boolean;
}

const SheetContent = React.forwardRef<React.ElementRef<typeof SheetPrimitive.Content>, SheetContentProps>(
  ({ side = "right", nested = false, className, children, ...props }, ref) => {
    const { t } = useTranslation();
    return (
    <SheetPortal>
      <SheetOverlay className={nested ? "z-[52]" : undefined} />
      <SheetPrimitive.Content ref={ref} data-modal-layer className={cn(sheetVariants({ side }), nested && "z-[53]", className)} {...props}>
        {children}
        {/* Z192: pole dotyku 44 px (HIG); rośnie POLE, nie glif. */}
        <SheetPrimitive.Close className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-lg opacity-70 ring-offset-background transition-opacity data-[state=open]:bg-secondary hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none">
          <X className="h-4 w-4" />
          <span className="sr-only">{t("a11y.close")}</span>
        </SheetPrimitive.Close>
      </SheetPrimitive.Content>
    </SheetPortal>
    );
  },
);
SheetContent.displayName = SheetPrimitive.Content.displayName;

const SheetHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col space-y-2 text-center sm:text-left", className)} {...props} />
);
SheetHeader.displayName = "SheetHeader";

const SheetFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2", className)} {...props} />
);
SheetFooter.displayName = "SheetFooter";

const SheetTitle = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Title ref={ref} className={cn("text-lg font-semibold text-foreground", className)} {...props} />
));
SheetTitle.displayName = SheetPrimitive.Title.displayName;

const SheetDescription = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Description ref={ref} className={cn("text-sm text-muted-foreground", className)} {...props} />
));
SheetDescription.displayName = SheetPrimitive.Description.displayName;

export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetOverlay,
  SheetPortal,
  SheetTitle,
  SheetTrigger,
};
